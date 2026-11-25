import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { stepOf, totpAt } from "../../src/modules/auth/auth.totp.js";
import { ADMIN_EMAIL, PASSWORD, startWorld, type World } from "../helpers/world.js";

let w: World;
const settle = () => new Promise((r) => setTimeout(r, 120));
/** The throttles are shared state: forget them so one test's wrong guesses do not count against the next. */
const clearThrottles = async () => {
  const keys = await w.container.redis.keys("bp:rl:*");
  if (keys.length) await w.container.redis.del(...keys);
};
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const codeNow = (secret: string, offsetSteps = 0) => totpAt(secret, stepOf(w.clock.ms) + offsetSteps);
const login = (agent: ReturnType<World["anonymous"]>, extra: object = {}) => agent.post("/api/v1/auth/login").send({ email: ADMIN_EMAIL, password: PASSWORD, ...extra });
const cookieHeader = (res: { headers: Record<string, unknown> }) => String((res.headers["set-cookie"] as string[] | undefined)?.[0] ?? "");

/** Turns two-factor on for the admin through the API, and returns the secret and recovery codes. */
async function turnOn(agent = w.api): Promise<{ secret: string; recoveryCodes: string[] }> {
  const setup = await agent.post("/api/v1/auth/2fa/setup");
  expect(setup.status, JSON.stringify(setup.body)).toBe(200);
  const secret = setup.body.data.secret as string;
  const enabled = await agent.post("/api/v1/auth/2fa/enable").send({ code: codeNow(secret) });
  expect(enabled.status, JSON.stringify(enabled.body)).toBe(200);
  return { secret, recoveryCodes: enabled.body.data.recoveryCodes as string[] };
}

/** Signs in with a code and returns the session's agent. */
async function signIn(secret: string, offsetSteps = 0) {
  const agent = w.anonymous();
  const first = await login(agent);
  expect(first.body.data.twoFactorRequired, JSON.stringify(first.body)).toBe(true);
  const done = await agent.post("/api/v1/auth/2fa/verify").send({ challengeId: first.body.data.challengeId, code: codeNow(secret, offsetSteps) });
  return { agent, done, first };
}

async function turnOff(secret: string) {
  w.clock.ms += 30_000 * 3; // a fresh step, so the code has not been used
  const res = await w.api.post("/api/v1/auth/2fa/disable").send({ password: PASSWORD, code: codeNow(secret) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  w = await startWorld({}, 51_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("turning two-factor sign-in on", () => {
  it("shows a secret and a QR address, and does not ask for a code at sign-in until the first code has worked", async () => {
    const setup = await w.api.post("/api/v1/auth/2fa/setup");
    expect(setup.status).toBe(200);
    expect(setup.body.data.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.data.otpauthUri).toContain(`secret=${setup.body.data.secret}`);
    expect(setup.body.data.otpauthUri).toContain(encodeURIComponent(ADMIN_EMAIL));
    expect(setup.headers["cache-control"]).toBe("no-store");

    expect((await w.api.get("/api/v1/auth/me")).body.data.user.twoFactorEnabled).toBe(false);
    const plain = await login(w.anonymous());
    expect(plain.body.data.user.email).toBe(ADMIN_EMAIL); // still an ordinary sign-in
    expect(cookieHeader(plain)).toContain("bp_sid=");
  });

  it("starting over replaces the pending secret, and the old one no longer works", async () => {
    const first = (await w.api.post("/api/v1/auth/2fa/setup")).body.data.secret as string;
    const second = (await w.api.post("/api/v1/auth/2fa/setup")).body.data.secret as string;
    expect(second).not.toBe(first);
    expect((await w.api.post("/api/v1/auth/2fa/enable").send({ code: codeNow(first) })).status).toBe(401);
  });

  it("refuses a wrong code, changes nothing, then turns on with the right one and returns eight recovery codes once", async () => {
    const secret = (await w.api.post("/api/v1/auth/2fa/setup")).body.data.secret as string;
    const wrong = await w.api.post("/api/v1/auth/2fa/enable").send({ code: codeNow(secret) === "000000" ? "000001" : "000000" });
    expect(wrong.status).toBe(401);
    expect((await one<{ totp_enabled_at: unknown }>("SELECT totp_enabled_at FROM users WHERE email = $1", [ADMIN_EMAIL])).totp_enabled_at).toBeNull();

    const on = await w.api.post("/api/v1/auth/2fa/enable").send({ code: codeNow(secret) });
    expect(on.status).toBe(200);
    expect(on.body.data.recoveryCodes).toHaveLength(8);
    expect(on.headers["cache-control"]).toBe("no-store");
    expect((await w.api.get("/api/v1/auth/me")).body.data.user.twoFactorEnabled).toBe(true);
    await turnOff(secret);
  });

  it("signs out every other session when it is turned on", async () => {
    const other = w.anonymous();
    expect((await login(other)).status).toBe(200);
    expect((await other.get("/api/v1/auth/me")).status).toBe(200);
    const { secret } = await turnOn();
    expect((await other.get("/api/v1/auth/me")).status).toBe(401);
    expect((await w.api.get("/api/v1/auth/me")).status).toBe(200); // the session that did it stays
    await turnOff(secret);
  });

  it("will not set up twice, and will not enable without a setup", async () => {
    const enableFirst = await w.api.post("/api/v1/auth/2fa/enable").send({ code: "123456" });
    expect(enableFirst.status).toBe(412);
    expect(enableFirst.body.error.details.code).toBe("SETUP_NOT_STARTED");
    const { secret } = await turnOn();
    expect((await w.api.post("/api/v1/auth/2fa/setup")).status).toBe(409);
    expect((await w.api.post("/api/v1/auth/2fa/enable").send({ code: codeNow(secret, 5) })).status).toBe(409);
    await turnOff(secret);
  });

  it("is refused without a login", async () => {
    for (const path of ["setup", "enable", "disable"]) expect((await w.anonymous().post(`/api/v1/auth/2fa/${path}`).send({ code: "123456", password: "x" })).status, path).toBe(401);
  });
});

describe("signing in with two-factor on", () => {
  let secret: string;
  let recoveryCodes: string[];

  beforeAll(async () => {
    ({ secret, recoveryCodes } = await turnOn());
  });
  beforeEach(clearThrottles);
  afterAll(async () => {
    await turnOff(secret);
  });

  it("answers a correct password with a challenge and no session", async () => {
    const agent = w.anonymous();
    const res = await login(agent);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ twoFactorRequired: true, challengeId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    expect(cookieHeader(res)).toBe("");
    expect((await agent.get("/api/v1/auth/me")).status).toBe(401);
  });

  it("a wrong password still looks exactly like it did before, and starts no challenge", async () => {
    const res = await w.anonymous().post("/api/v1/auth/login").send({ email: ADMIN_EMAIL, password: "not the password at all" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe("Invalid email or password");
  });

  it("a correct code finishes the sign-in with a session", async () => {
    w.clock.ms += 90_000;
    const { agent, done } = await signIn(secret);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data.user).toMatchObject({ email: ADMIN_EMAIL, twoFactorEnabled: true });
    expect(cookieHeader(done)).toContain("bp_sid=");
    expect(cookieHeader(done)).toContain("HttpOnly");
    expect((await agent.get("/api/v1/auth/me")).status).toBe(200);
  });

  it("a code works once: the same code, still showing in the app, is refused the second time", async () => {
    w.clock.ms += 90_000;
    const code = codeNow(secret);
    const a = await login(w.anonymous());
    const b = await login(w.anonymous());
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: a.body.data.challengeId, code })).status).toBe(200);
    const replay = await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: b.body.data.challengeId, code });
    expect(replay.status).toBe(401);
    expect(cookieHeader(replay)).toBe("");
    w.clock.ms += 30_000; // the next code works
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: b.body.data.challengeId, code: codeNow(secret) })).status).toBe(200);
  });

  it("two requests with the same code at the same moment: exactly one signs in", async () => {
    w.clock.ms += 90_000;
    const code = codeNow(secret);
    const ids = await Promise.all(Array.from({ length: 4 }, async () => (await login(w.anonymous())).body.data.challengeId as string));
    const results = await Promise.all(ids.map((challengeId) => w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId, code })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 401)).toHaveLength(3);
  });

  it("a challenge works once", async () => {
    w.clock.ms += 90_000;
    const first = await login(w.anonymous());
    const id = first.body.data.challengeId as string;
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: id, code: codeNow(secret) })).status).toBe(200);
    w.clock.ms += 30_000;
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: id, code: codeNow(secret) })).status).toBe(401);
  });

  it("a challenge is destroyed after five wrong codes, so even the right code is too late", async () => {
    w.clock.ms += 90_000;
    const id = (await login(w.anonymous())).body.data.challengeId as string;
    const right = codeNow(secret);
    const wrong = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: id, code: wrong })).status).toBe(401);
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: id, code: right })).status).toBe(401);
  });

  it("a made-up or malformed challenge is refused, and the body must carry exactly one kind of code", async () => {
    const verify = (body: object) => w.anonymous().post("/api/v1/auth/2fa/verify").send(body);
    expect((await verify({ challengeId: "A".repeat(43), code: "123456" })).status).toBe(401);
    expect((await verify({ challengeId: "short", code: "123456" })).status).toBe(400);
    const id = (await login(w.anonymous())).body.data.challengeId as string;
    expect((await verify({ challengeId: id })).status).toBe(400);
    expect((await verify({ challengeId: id, code: "123456", recoveryCode: "k3v9m-x7q2a" })).status).toBe(400);
    expect((await verify({ challengeId: id, code: "12345" })).status).toBe(400);
  });

  it("one person's challenge cannot be finished with another person's code", async () => {
    const other = await w.addSecondUser();
    const otherSecret = (await other.agent.post("/api/v1/auth/2fa/setup")).body.data.secret as string;
    expect((await other.agent.post("/api/v1/auth/2fa/enable").send({ code: codeNow(otherSecret) })).status).toBe(200);
    w.clock.ms += 90_000;
    const mine = (await login(w.anonymous())).body.data.challengeId as string;
    const res = await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: mine, code: codeNow(otherSecret) });
    expect(res.status).toBe(401);
  });

  it("a recovery code signs in once, is used up, and is noted", async () => {
    const code = recoveryCodes[0]!;
    const a = await login(w.anonymous());
    const used = await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: a.body.data.challengeId, recoveryCode: code.toUpperCase() });
    expect(used.status, JSON.stringify(used.body)).toBe(200);
    const b = await login(w.anonymous());
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: b.body.data.challengeId, recoveryCode: code })).status).toBe(401); // used up
    expect((await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: b.body.data.challengeId, recoveryCode: recoveryCodes[1] })).status).toBe(200);
    await settle();
    const log = (await w.pool.query("SELECT action, details FROM audit_log WHERE action IN ('auth.recovery_code_used', 'auth.2fa_failed') ORDER BY id")).rows;
    expect(log.map((r) => r.action)).toContain("auth.recovery_code_used");
    expect(log.find((r) => r.action === "auth.recovery_code_used")?.details).toEqual({ remaining: 7 });
    expect(JSON.stringify(log)).not.toContain(code);
  });

  it("remembers the choice made at the password step, through the code step", async () => {
    w.clock.ms += 90_000;
    const agent = w.anonymous();
    const first = await login(agent, { rememberMe: true });
    const done = await agent.post("/api/v1/auth/2fa/verify").send({ challengeId: first.body.data.challengeId, code: codeNow(secret) });
    expect(cookieHeader(done)).toContain(`Max-Age=${30 * 86_400}`);
  });

  it("limits how many wrong codes one person can try across challenges", async () => {
    const keys = await w.container.redis.keys("bp:rl:*");
    if (keys.length) await w.container.redis.del(...keys);
    w.clock.ms += 90_000;
    let limited: Awaited<ReturnType<typeof login>> | undefined;
    for (let i = 0; i < 14 && !limited; i++) {
      const id = (await login(w.anonymous())).body.data.challengeId as string;
      const res = await w.anonymous().post("/api/v1/auth/2fa/verify").send({ challengeId: id, code: "000000" });
      if (res.status === 429) limited = res;
    }
    expect(limited, "expected a 429 within 14 tries").toBeDefined();
    expect(limited!.body.error.code).toBe("RATE_LIMITED");
    const left = await w.container.redis.keys("bp:rl:*");
    if (left.length) await w.container.redis.del(...left);
  });
});

describe("turning it off", () => {
  it("needs the password and a code, and a recovery code works instead of a code", async () => {
    const { secret, recoveryCodes } = await turnOn();
    w.clock.ms += 90_000;
    expect((await w.api.post("/api/v1/auth/2fa/disable").send({ password: "wrong password!!", code: codeNow(secret) })).status).toBe(401);
    expect((await w.api.post("/api/v1/auth/2fa/disable").send({ password: PASSWORD, code: "000000" })).status).toBe(401);
    expect((await w.api.post("/api/v1/auth/2fa/disable").send({ password: PASSWORD })).status).toBe(400);
    expect((await w.api.get("/api/v1/auth/me")).body.data.user.twoFactorEnabled).toBe(true); // nothing changed

    const off = await w.api.post("/api/v1/auth/2fa/disable").send({ password: PASSWORD, recoveryCode: recoveryCodes[0] });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.data).toEqual({ disabled: true });
    expect((await w.api.get("/api/v1/auth/me")).body.data.user.twoFactorEnabled).toBe(false);
    const plain = await login(w.anonymous());
    expect(plain.body.data.user.email).toBe(ADMIN_EMAIL); // an ordinary sign-in again
    const row = await one<{ totp_secret: string | null; recovery_codes_hash: string[] }>("SELECT totp_secret, recovery_codes_hash FROM users WHERE email = $1", [ADMIN_EMAIL]);
    expect(row).toEqual({ totp_secret: null, recovery_codes_hash: [] });
  });

  it("says so when it is not on", async () => {
    const res = await w.api.post("/api/v1/auth/2fa/disable").send({ password: PASSWORD, code: "123456" });
    expect(res.status).toBe(412);
    expect(res.body.error.details.code).toBe("NOT_ENABLED");
  });

  it("is what the operator's reset does too, for someone who lost their phone", async () => {
    const { secret } = await turnOn();
    const user = await w.container.services.users.findByEmail(ADMIN_EMAIL);
    await w.container.services.users.clearTotp(user!.id);
    expect((await login(w.anonymous())).body.data.user.email).toBe(ADMIN_EMAIL);
    expect(secret).toBeTruthy();
  });
});

describe("what is stored and logged", () => {
  it("keeps the secret only sealed, never in the audit log, the activity page, or any response but setup", async () => {
    const setup = await w.api.post("/api/v1/auth/2fa/setup");
    const secret = setup.body.data.secret as string;
    const enable = await w.api.post("/api/v1/auth/2fa/enable").send({ code: codeNow(secret) });
    const stored = await one<{ totp_secret: string }>("SELECT totp_secret FROM users WHERE email = $1", [ADMIN_EMAIL]);
    expect(stored.totp_secret).not.toContain(secret);
    expect(JSON.parse(stored.totp_secret)).toEqual({ ciphertext: expect.any(String), iv: expect.any(String), authTag: expect.any(String), keyId: expect.any(String) });
    await settle();
    const audit = JSON.stringify((await w.pool.query("SELECT * FROM audit_log")).rows);
    expect(audit).not.toContain(secret);
    for (const code of enable.body.data.recoveryCodes as string[]) expect(audit).not.toContain(code);
    expect(JSON.stringify((await w.api.get("/api/v1/auth/me")).body)).not.toContain(secret);
    const hashes = (await one<{ recovery_codes_hash: string[] }>("SELECT recovery_codes_hash FROM users WHERE email = $1", [ADMIN_EMAIL])).recovery_codes_hash;
    expect(hashes).toHaveLength(8);
    for (const code of enable.body.data.recoveryCodes as string[]) expect(hashes).not.toContain(code);
    await turnOff(secret);
  });

  it("writes the changes and sign-ins to the activity page in words", async () => {
    const { secret } = await turnOn();
    await settle();
    const month = new Date().toISOString().slice(0, 7);
    const messages = ((await w.api.get(`/api/v1/accounts/${w.accountId}/activity?month=${month}&limit=100`)).body.data as { message: string }[]).map((m) => m.message);
    expect(messages).toContain("Two-factor sign-in turned on");
    await turnOff(secret);
    await settle();
    expect(((await w.api.get(`/api/v1/accounts/${w.accountId}/activity?month=${month}&limit=100`)).body.data as { message: string }[]).map((m) => m.message)).toContain("Two-factor sign-in turned off");
  });
});

describe("remember me", () => {
  const sessionTtls = async (): Promise<number[]> => {
    const keys = (await w.container.redis.keys("bp:session:*")).filter((k) => !k.includes(":user:"));
    return Promise.all(keys.map((k) => w.container.redis.ttl(k)));
  };

  it("gives a cookie, and a session, that last thirty days when ticked and the usual twelve hours when not", async () => {
    const normal = await login(w.anonymous());
    expect(cookieHeader(normal)).toContain("Max-Age=43200");
    const remembered = await login(w.anonymous(), { rememberMe: true });
    expect(cookieHeader(remembered)).toContain(`Max-Age=${30 * 86_400}`);
    const ttls = await sessionTtls();
    expect(Math.max(...ttls)).toBeGreaterThan(29 * 86_400);
    expect(ttls.some((t) => t > 0 && t <= 43_200)).toBe(true);
  });

  /** The key of the one session a sign-in creates, found as the key that was not there before. */
  const keyOfNewSession = async (signIn: () => Promise<unknown>): Promise<string> => {
    const list = async () => (await w.container.redis.keys("bp:session:*")).filter((k) => !k.includes(":user:"));
    const before = new Set(await list());
    await signIn();
    const added = (await list()).filter((k) => !before.has(k));
    expect(added).toHaveLength(1);
    return added[0]!;
  };

  it("keeps a remembered session at its own length when it is used, and a normal one at its own", async () => {
    const remembered = w.anonymous();
    const normal = w.anonymous();
    const rememberedKey = await keyOfNewSession(() => login(remembered, { rememberMe: true }));
    const normalKey = await keyOfNewSession(() => login(normal));
    for (let i = 0; i < 3; i++) {
      expect((await remembered.get("/api/v1/auth/me")).status).toBe(200);
      expect((await normal.get("/api/v1/auth/me")).status).toBe(200);
    }
    expect(await w.container.redis.ttl(rememberedKey)).toBeGreaterThan(29 * 86_400); // not cut to twelve hours by being used
    const normalTtl = await w.container.redis.ttl(normalKey);
    expect(normalTtl).toBeGreaterThan(0);
    expect(normalTtl).toBeLessThanOrEqual(43_200); // and a normal one is not stretched to thirty days
  });

  it("is still signed out by a password change, remembered or not", async () => {
    const remembered = w.anonymous();
    await login(remembered, { rememberMe: true });
    expect((await remembered.get("/api/v1/auth/me")).status).toBe(200);
    const next = "another long passphrase 2026";
    expect((await w.api.post("/api/v1/auth/change-password").send({ oldPassword: PASSWORD, newPassword: next })).status).toBe(200);
    expect((await remembered.get("/api/v1/auth/me")).status).toBe(401);
    expect((await w.api.post("/api/v1/auth/change-password").send({ oldPassword: next, newPassword: PASSWORD })).status).toBe(200);
  });
});
