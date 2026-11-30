import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContainer } from "../../src/container.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { seededRng } from "../../src/shared/domain/random.js";
import { TOKEN_A, startWorld, type World } from "../helpers/world.js";

const SYSTEM_TOKEN = "TOKEN-SYSTEM-SECRET-5a6b7c8d9e0f1a2b";
const body = (res: { body: unknown }) => res.body as { data: any; error: any };

let w: World;
const searchCalls = () => w.fln.callsTo(/\/projects\/0\.1\/projects\/(active\/)?$/);
const lastRun = async () => (await w.pool.query<{ outcome: string; account_id: string | null; token_source: string | null; error_code: string | null }>("SELECT outcome, account_id, token_source, error_code FROM poll_runs ORDER BY id DESC LIMIT 1")).rows[0]!;

beforeAll(async () => {
  // The system token belongs to its own Freelancer user, not to any connected account.
  w = await startWorld({}, 51_000_000, { INGEST_FLN_TOKEN: SYSTEM_TOKEN, INGEST_FLN_TOKEN_GENERATED_AT: "2026-11-14" });
  w.fln.addToken(SYSTEM_TOKEN, { id: 9001, jobs: [] });
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("the shared poller with a system token", () => {
  it("searches and fetches client details with the system token, and never with a connected account's", async () => {
    w.fln.reset();
    const { freelancerId } = await w.match();
    const calls = searchCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.token === SYSTEM_TOKEN)).toBe(true);
    expect(w.fln.calls.some((c) => c.token === TOKEN_A && /projects/.test(c.path))).toBe(false);
    expect(freelancerId).toBeGreaterThan(0);
    expect(await lastRun()).toMatchObject({ outcome: "ok", account_id: null, token_source: "system", error_code: null });
  });

  it("counts the calls against the system's own budget, not the account's", async () => {
    const used = async (subject: string) => (await w.container.rateBudget.usage(subject, "search_details")).reduce((n, u) => n + u.used, 0);
    expect(await used("system:ingest")).toBeGreaterThan(0);
    expect(await used(`account:${w.accountId}`)).toBe(0);
  });

  it("still places and imports with each account's own token", async () => {
    w.fln.reset();
    await w.container.services.skills.sync(w.userId, w.accountId);
    expect(w.fln.callsTo(/users\/0\.1\/self/).every((c) => c.token === TOKEN_A)).toBe(true);
    expect(w.fln.callsTo(/users\/0\.1\/self/).length).toBeGreaterThan(0);
    await w.container.services.externalBids.importAll();
    expect(w.fln.callsTo(/projects\/0\.1\/bids/).length).toBeGreaterThan(0);
    expect(w.fln.callsTo(/projects\/0\.1\/bids/).every((c) => c.token === TOKEN_A)).toBe(true);
  });

  it("reports the system token as healthy to an administrator", async () => {
    const res = await w.api.get("/api/v1/admin/poller");
    expect(res.status).toBe(200);
    expect(body(res).data).toMatchObject({ source: "system", lastOutcome: "ok", lastErrorCode: null, rejected: false });
    expect(JSON.stringify(res.body)).not.toContain(SYSTEM_TOKEN);
  });

  it("tells the administrator when the system token expires, once they have said when it was generated (a token lasts 30 days)", async () => {
    const res = await w.api.get("/api/v1/admin/poller");
    expect(body(res).data.systemToken).toEqual({ generatedAt: "2026-11-14T00:00:00.000Z", expiresAt: "2026-12-14T00:00:00.000Z", daysLeft: 20, expired: false, expiringSoon: false });
  });

  it("does not fall back to an account's token when Freelancer refuses the system token, and says so", async () => {
    w.fln.revoked.add(SYSTEM_TOKEN);
    w.fln.reset();
    w.fln.searchResults = [];
    w.clock.ms += 15_000;
    await expect(w.container.services.ingest.pollOnce()).rejects.toBeInstanceOf(FlnError);

    expect(w.fln.calls.length).toBeGreaterThan(0);
    expect(w.fln.calls.every((c) => c.token === SYSTEM_TOKEN), "no call was made with any other token").toBe(true);
    expect(await lastRun()).toMatchObject({ outcome: "error", account_id: null, token_source: "system", error_code: "HTTP_401" });

    const res = await w.api.get("/api/v1/admin/poller");
    expect(body(res).data).toMatchObject({ source: "system", lastOutcome: "error", lastErrorCode: "HTTP_401", rejected: true });
    // The connected account itself is untouched: a refused system token is not its problem.
    const status = (await w.pool.query<{ status: string }>("SELECT status FROM freelancer_accounts WHERE id = $1", [w.accountId])).rows[0]!.status;
    expect(status).toBe("active");
  });

  it("recovers by itself once the token works again", async () => {
    w.fln.revoked.delete(SYSTEM_TOKEN);
    w.clock.ms += 15_000;
    await w.container.services.ingest.pollOnce();
    expect(body(await w.api.get("/api/v1/admin/poller")).data).toMatchObject({ lastOutcome: "ok", rejected: false });
  });
});

describe("the shared poller without a system token", () => {
  it("uses the first active account's token, as before", async () => {
    // A second container on the same database and Redis, started without INGEST_FLN_TOKEN.
    const { INGEST_FLN_TOKEN: _removed, ...env } = w.infra.env as typeof w.infra.env & { INGEST_FLN_TOKEN?: string };
    const plain = createContainer({ ...env, BID_MAX_SIMILARITY: 1 }, "plain", { readers: w.fln.factory, now: () => new Date(w.clock.ms), rng: seededRng(9) });
    try {
      w.fln.reset();
      w.clock.ms += 15_000;
      await plain.services.ingest.pollOnce();
      expect(searchCalls().every((c) => c.token === TOKEN_A)).toBe(true);
      expect(await lastRun()).toMatchObject({ outcome: "ok", account_id: String(w.accountId), token_source: "account" });
    } finally {
      await Promise.allSettled(plain.closers.map((c) => c.close()));
    }
  });
});
