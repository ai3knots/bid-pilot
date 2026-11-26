import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { OWNER_DISABLED_REASON } from "../../src/modules/accounts/accounts.types.js";
import { ConflictError } from "../../src/shared/errors/appError.js";
import { PASSWORD, startWorld, type World } from "../helpers/world.js";

const TEMP_PASSWORD = "temporary passphrase one";
const OWN_PASSWORD = "my own long passphrase 2026";
const body = (res: { body: unknown }) => res.body as { data: any; error: any };

let w: World;
let server: Server;
let base: string;

/** One Freelancer account per person: each gets its own token and Freelancer id in the fake. */
let nextFlnId = 7000;
const tokenFor = (label: string): string => {
  const token = `TOKEN-${label.toUpperCase()}-SECRET-0a1b2c3d4e5f6a7b`;
  w.fln.addToken(token, { id: nextFlnId++, jobs: [{ id: 3, name: "PHP" }] });
  return token;
};

/** Creates a person as the administrator does, and (optionally) connects an account for them. Returns what a test needs. */
async function addPerson(email: string, opts: { account?: boolean; changePassword?: boolean } = {}) {
  const created = await w.api.post("/api/v1/admin/users").send({ email, password: TEMP_PASSWORD });
  expect(created.status, "create user").toBe(201);
  const userId = body(created).data.id as number;
  let accountId: number | null = null;
  let token: string | null = null;
  if (opts.account !== false) {
    token = tokenFor(email.split("@")[0] ?? "x");
    const connected = await w.api.post(`/api/v1/admin/users/${userId}/accounts`).send({ token, label: `${email} account` });
    expect(connected.status, "connect account").toBe(201);
    accountId = body(connected).data.id as number;
  }
  const agent = w.anonymous();
  expect((await agent.post("/api/v1/auth/login").send({ email, password: TEMP_PASSWORD })).status).toBe(200);
  if (opts.changePassword !== false) {
    expect((await agent.post("/api/v1/auth/change-password").send({ oldPassword: TEMP_PASSWORD, newPassword: OWN_PASSWORD })).status).toBe(200);
  }
  return { userId, accountId, token, agent };
}

beforeAll(async () => {
  w = await startWorld();
  server = createApp(w.container, buildApiRouter(w.container)).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 240_000);

afterAll(async () => {
  w.container.sse.closeAll();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await w.stop();
});

describe("creating a person", () => {
  it("makes them sign in with the password you chose and replace it before doing anything else", async () => {
    const created = await w.api.post("/api/v1/admin/users").send({ email: "New.Person@Example.com", password: TEMP_PASSWORD });
    expect(created.status).toBe(201);
    expect(body(created).data).toMatchObject({ email: "new.person@example.com", role: "operator", disabled: false, mustChangePassword: true, twoFactorEnabled: false });
    expect(JSON.stringify(created.body)).not.toMatch(/hash|argon|totp|recovery/i);

    const person = w.anonymous();
    const login = await person.post("/api/v1/auth/login").send({ email: "new.person@example.com", password: TEMP_PASSWORD });
    expect(body(login).data.user.mustChangePassword).toBe(true);

    // Everything but "who am I" and the password change is refused until the password is replaced.
    for (const path of ["/api/v1/accounts", "/api/v1/events"]) {
      const res = await person.get(path);
      expect(res.status, path).toBe(412);
      expect(body(res).error.details.code, path).toBe("PASSWORD_CHANGE_REQUIRED");
    }
    expect((await person.get("/api/v1/auth/me")).status).toBe(200);

    expect((await person.post("/api/v1/auth/change-password").send({ oldPassword: TEMP_PASSWORD, newPassword: OWN_PASSWORD })).status).toBe(200);
    expect((await person.get("/api/v1/accounts")).status).toBe(200);
    expect(body(await person.get("/api/v1/auth/me")).data.user.mustChangePassword).toBe(false);
  });

  it("refuses a duplicate email, a weak password and an unknown role, without echoing the password", async () => {
    const duplicate = await w.api.post("/api/v1/admin/users").send({ email: "NEW.person@example.com", password: TEMP_PASSWORD });
    expect(duplicate.status).toBe(409);
    const weak = await w.api.post("/api/v1/admin/users").send({ email: "weak@example.com", password: "short" });
    expect(weak.status).toBe(400);
    expect(JSON.stringify(weak.body)).not.toContain("short");
    expect((await w.api.post("/api/v1/admin/users").send({ email: "r@example.com", password: TEMP_PASSWORD, role: "owner" })).status).toBe(400);
  });

  it("records who created them, and the audit entry holds no password", async () => {
    const rows = (await w.pool.query<{ details: unknown; actor_user_id: string }>("SELECT details, actor_user_id FROM audit_log WHERE action = 'user.created' ORDER BY id")).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => Number(r.actor_user_id) === w.userId)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(TEMP_PASSWORD);
    const creator = (await w.pool.query<{ created_by: string | null }>("SELECT created_by FROM users WHERE email = 'new.person@example.com'")).rows[0];
    expect(Number(creator?.created_by)).toBe(w.userId);
  });
});

describe("what an operator cannot do", () => {
  it("is refused every administrator route and cannot connect an account", async () => {
    const op = await addPerson("rbac@example.com", { account: false });
    const attempts: [string, string][] = [
      ["get", "/admin/users"],
      ["post", "/admin/users"],
      ["patch", `/admin/users/${w.userId}`],
      ["post", `/admin/users/${w.userId}/reset-password`],
      ["post", `/admin/users/${w.userId}/reset-2fa`],
      ["post", `/admin/users/${w.userId}/accounts`],
      ["get", "/admin/accounts"],
      ["get", "/admin/poller"],
      ["get", "/admin/kill-switch"],
      ["put", "/admin/kill-switch"],
      ["post", "/accounts"],
    ];
    for (const [method, path] of attempts) {
      const res = await (op.agent as any)[method](`/api/v1${path}`).send({ email: "x@example.com", password: TEMP_PASSWORD, token: tokenFor("sneaky"), reason: "no" });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(body(res).error.code).toBe("FORBIDDEN");
    }
    // Nothing happened: the administrator is still an administrator, and no account appeared.
    expect(body(await w.api.get("/api/v1/auth/me")).data.user.role).toBe("admin");
    expect(body(await op.agent.get("/api/v1/accounts")).data).toEqual([]);
  });

  it("can still replace the token of their own account", async () => {
    const op = await addPerson("renewer@example.com");
    const freelancerId = (await w.pool.query<{ freelancer_user_id: string }>("SELECT freelancer_user_id FROM freelancer_accounts WHERE id = $1", [op.accountId])).rows[0]!.freelancer_user_id;
    const fresh = "TOKEN-RENEWER-FRESH-0a1b2c3d4e5f6a7b";
    w.fln.addToken(fresh, { id: Number(freelancerId), jobs: [{ id: 3, name: "PHP" }] });
    const res = await op.agent.put(`/api/v1/accounts/${op.accountId}/token`).send({ token: fresh });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(fresh);
  });
});

describe("separate people, separate data", () => {
  it("shows each person only their own accounts, and keeps another person's account pages closed even to the administrator", async () => {
    const one = await addPerson("iso-one@example.com");
    const two = await addPerson("iso-two@example.com");

    expect(body(await one.agent.get("/api/v1/accounts")).data.map((a: { id: number }) => a.id)).toEqual([one.accountId]);
    expect(body(await two.agent.get("/api/v1/accounts")).data.map((a: { id: number }) => a.id)).toEqual([two.accountId]);

    for (const path of ["", "/skills", "/templates", "/filters/bid", "/autobid", "/bids", "/profiles", "/activity"]) {
      expect((await one.agent.get(`/api/v1/accounts/${two.accountId}${path}`)).status, `person one on ${path}`).toBe(404);
      expect((await w.api.get(`/api/v1/accounts/${one.accountId}${path}`)).status, `administrator on ${path}`).toBe(404);
    }
    expect((await one.agent.put(`/api/v1/accounts/${two.accountId}/token`).send({ token: two.token })).status).toBe(404);
  });

  it("gives the administrator an overview with owners and token state, and never a token", async () => {
    const person = await addPerson("overview@example.com");
    const res = await w.api.get("/api/v1/admin/accounts");
    expect(res.status).toBe(200);
    const row = (body(res).data as { id: number; ownerEmail: string; token: { daysLeft: number } }[]).find((a) => a.id === person.accountId);
    expect(row).toMatchObject({ ownerEmail: "overview@example.com", status: "active" });
    expect(row?.token.daysLeft).toBeGreaterThan(0);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(person.token!);
    expect(text).not.toMatch(/ciphertext|authTag|auth_tag/i);
  });

  it("audits an account the administrator connected, as theirs", async () => {
    const person = await addPerson("audited@example.com");
    const row = (await w.pool.query<{ actor_user_id: string; details: { byAdmin?: boolean } }>("SELECT actor_user_id, details FROM audit_log WHERE action = 'account.connected' AND account_id = $1", [person.accountId])).rows[0];
    expect(Number(row?.actor_user_id)).toBe(w.userId);
    expect(row?.details.byAdmin).toBe(true);
  });

  it("refuses to connect an account that is already someone else's, or for a disabled person", async () => {
    const taken = await w.api.post(`/api/v1/admin/users/${(await addPerson("taker@example.com", { account: false })).userId}/accounts`).send({ token: "TOKEN-A-SECRET-8f3a91c2d4e5b6a7" });
    expect(taken.status).toBe(409);

    const gone = await addPerson("gone-already@example.com", { account: false });
    expect((await w.api.patch(`/api/v1/admin/users/${gone.userId}`).send({ disabled: true })).status).toBe(200);
    const res = await w.api.post(`/api/v1/admin/users/${gone.userId}/accounts`).send({ token: tokenFor("late") });
    expect(res.status).toBe(409);
    expect(body(res).error.details.code).toBe("USER_DISABLED");
  });
});

describe("disabling and enabling a person", () => {
  /** A stream on the real server, read until it ends. */
  async function openStream(cookie: string) {
    const controller = new AbortController();
    const res = await fetch(`${base}/api/v1/events`, { headers: { cookie, accept: "text/event-stream" }, signal: controller.signal });
    const state = { status: res.status, ended: false, text: "" };
    void (async () => {
      try {
        for await (const chunk of res.body!) state.text += new TextDecoder().decode(chunk);
      } catch {
        /* aborted */
      } finally {
        state.ended = true;
      }
    })();
    return { state, close: () => controller.abort() };
  }
  const settle = async (check: () => boolean | Promise<boolean>, ms = 5_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return true;
      await sleep(50);
    }
    return false;
  };

  it("signs them out, ends their live streams, pauses their account so nothing runs for them, and undoes only that on enabling", async () => {
    const person = await addPerson("leaver@example.com");
    const login = await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "leaver@example.com", password: OWN_PASSWORD }) });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const stream = await openStream(cookie);
    expect(stream.state.status).toBe(200);
    expect(await settle(() => stream.state.text.includes("ready"))).toBe(true);
    expect((await w.container.services.accounts.listActive()).some((a) => a.id === person.accountId)).toBe(true);

    const res = await w.api.patch(`/api/v1/admin/users/${person.userId}`).send({ disabled: true });
    expect(res.status).toBe(200);
    expect(body(res).data.disabled).toBe(true);

    expect(await settle(() => stream.state.ended), "the open stream closes").toBe(true);
    stream.close();
    expect((await person.agent.get("/api/v1/auth/me")).status).toBe(401);
    expect((await w.anonymous().post("/api/v1/auth/login").send({ email: "leaver@example.com", password: OWN_PASSWORD })).status).toBe(401);

    const account = (await w.pool.query<{ status: string; paused_reason: string | null }>("SELECT status, paused_reason FROM freelancer_accounts WHERE id = $1", [person.accountId])).rows[0];
    expect(account).toEqual({ status: "paused", paused_reason: OWNER_DISABLED_REASON });
    expect((await w.container.services.accounts.listActive()).some((a) => a.id === person.accountId), "nothing polls, imports or bids for them").toBe(false);

    const back = await w.api.patch(`/api/v1/admin/users/${person.userId}`).send({ disabled: false });
    expect(body(back).data.disabled).toBe(false);
    expect((await person.agent.get("/api/v1/auth/me")).status, "the old session stays dead after enabling").toBe(401);
    expect((await w.container.services.accounts.listActive()).some((a) => a.id === person.accountId)).toBe(true);
    expect((await w.anonymous().post("/api/v1/auth/login").send({ email: "leaver@example.com", password: OWN_PASSWORD })).status).toBe(200);
  });

  it("never lists an account whose owner is disabled, even if the account itself is still active", async () => {
    const person = await addPerson("orphan@example.com");
    await w.pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [person.userId]);
    expect((await w.pool.query<{ status: string }>("SELECT status FROM freelancer_accounts WHERE id = $1", [person.accountId])).rows[0]!.status).toBe("active");
    expect((await w.container.services.accounts.listActive()).some((a) => a.id === person.accountId)).toBe(false);
    await w.pool.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [person.userId]);
    expect((await w.container.services.accounts.listActive()).some((a) => a.id === person.accountId)).toBe(true);
  });

  it("does not undo a pause the person chose themselves, or one the system made", async () => {
    const chooser = await addPerson("chooser@example.com");
    expect((await chooser.agent.patch(`/api/v1/accounts/${chooser.accountId}`).send({ status: "paused" })).status).toBe(200);
    const restricted = await addPerson("restricted@example.com");
    await w.container.services.accounts.restrict(restricted.accountId!, "test restriction");

    for (const p of [chooser, restricted]) {
      await w.api.patch(`/api/v1/admin/users/${p.userId}`).send({ disabled: true });
      await w.api.patch(`/api/v1/admin/users/${p.userId}`).send({ disabled: false });
    }
    const rows = (await w.pool.query<{ id: string; status: string }>("SELECT id, status FROM freelancer_accounts WHERE id = ANY($1)", [[chooser.accountId, restricted.accountId]])).rows;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [String(chooser.accountId)]: "paused", [String(restricted.accountId)]: "restricted" });
  });

  it("applies a role change on the very next request", async () => {
    const person = await addPerson("promoted@example.com", { account: false });
    expect((await person.agent.get("/api/v1/admin/users")).status).toBe(403);
    expect((await w.api.patch(`/api/v1/admin/users/${person.userId}`).send({ role: "admin" })).status).toBe(200);
    expect((await person.agent.get("/api/v1/admin/users")).status).toBe(200);
    expect((await w.api.patch(`/api/v1/admin/users/${person.userId}`).send({ role: "operator" })).status).toBe(200);
    expect((await person.agent.get("/api/v1/admin/users")).status).toBe(403);
  });

  it("answers 404 for an unknown person and 400 for an empty change", async () => {
    expect((await w.api.patch("/api/v1/admin/users/999999").send({ disabled: true })).status).toBe(404);
    expect((await w.api.patch(`/api/v1/admin/users/${w.userId}`).send({})).status).toBe(400);
  });
});

describe("resetting a password or two-factor sign-in", () => {
  it("signs the person out, and makes them replace the password the administrator chose", async () => {
    const person = await addPerson("forgetful@example.com", { account: false });
    const reset = await w.api.post(`/api/v1/admin/users/${person.userId}/reset-password`).send({ password: "a brand new temporary one" });
    expect(reset.status).toBe(200);
    expect((await person.agent.get("/api/v1/auth/me")).status, "old session ended").toBe(401);
    expect((await w.anonymous().post("/api/v1/auth/login").send({ email: "forgetful@example.com", password: OWN_PASSWORD })).status).toBe(401);
    const again = w.anonymous();
    const login = await again.post("/api/v1/auth/login").send({ email: "forgetful@example.com", password: "a brand new temporary one" });
    expect(body(login).data.user.mustChangePassword).toBe(true);
    expect((await again.get("/api/v1/accounts")).status).toBe(412);
  });

  it("turns two-factor sign-in off for someone who lost their phone", async () => {
    const person = await addPerson("lostphone@example.com", { account: false });
    await w.pool.query("UPDATE users SET totp_secret = 'sealed', totp_enabled_at = now() WHERE id = $1", [person.userId]);
    expect(body(await w.anonymous().post("/api/v1/auth/login").send({ email: "lostphone@example.com", password: OWN_PASSWORD })).data.twoFactorRequired).toBe(true);

    expect((await w.api.post(`/api/v1/admin/users/${person.userId}/reset-2fa`).send({})).status).toBe(200);
    expect((await person.agent.get("/api/v1/auth/me")).status, "signed out").toBe(401);
    const login = await w.anonymous().post("/api/v1/auth/login").send({ email: "lostphone@example.com", password: OWN_PASSWORD });
    expect(body(login).data.user.twoFactorEnabled).toBe(false);
  });
});

describe("the last administrator", () => {
  it("can be neither disabled nor demoted", async () => {
    const disable = await w.api.patch(`/api/v1/admin/users/${w.userId}`).send({ disabled: true });
    expect(disable.status).toBe(409);
    expect(body(disable).error.details.code).toBe("LAST_ADMIN");
    const demote = await w.api.patch(`/api/v1/admin/users/${w.userId}`).send({ role: "operator" });
    expect(demote.status).toBe(409);
    expect(body(await w.api.get("/api/v1/auth/me")).data.user).toMatchObject({ role: "admin" });
    expect((await w.container.services.users.findById(w.userId))?.disabledAt).toBeNull();
  });

  it("holds when two administrators are removed at the same moment", async () => {
    const users = w.container.services.users;
    const second = await users.create({ email: "second-admin@example.com", password: PASSWORD, role: "admin" });
    // Both demotions are started together. Whichever the database lets in first wins; the other must be refused.
    const settled = await Promise.allSettled([users.setRole(w.userId, "operator"), users.setRole(second.id, "operator")]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const refused = settled.find((s) => s.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(ConflictError);
    const admins = (await w.pool.query("SELECT id FROM users WHERE role = 'admin' AND disabled_at IS NULL")).rows;
    expect(admins).toHaveLength(1);
  });
});
