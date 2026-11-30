// Integration tests for the fixes that came out of the Freelancer API audit of 2026-11-30, on a real database and Redis with the
// fake Freelancer: what a token must be allowed to do, how long it lasts, what Freelancer says about the account, bids that
// vanished, the search's paging and filters, and a budget that learns from the limits Freelancer publishes.
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FLN_RATE_LIMITS } from "../../src/config/limits.js";
import { RateBudget } from "../../src/infra/redis/rateBudget.js";
import { ValidationError } from "../../src/shared/errors/appError.js";
import { rawProject } from "../helpers/rawApi.js";
import { TOKEN_A, startWorld, type World } from "../helpers/world.js";

const DAY = 86_400_000;
let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: string }>(sql, params)).n);
const accounts = () => w.container.services.accounts;
const status = async () => (await one<{ status: string; paused_reason: string | null }>("SELECT status, paused_reason FROM freelancer_accounts WHERE id = $1", [w.accountId]));
const reactivate = () => w.pool.query("UPDATE freelancer_accounts SET status = 'active', paused_reason = NULL WHERE id = $1", [w.accountId]);
const clearLimiter = async () => {
  const keys = await w.container.redis.keys("bp:rl:*");
  if (keys.length) await w.container.redis.del(...keys);
};
const standing = () => {
  const profile = w.fln.profiles.get(TOKEN_A);
  if (!profile) throw new Error("the world's token is missing");
  return profile;
};

beforeAll(async () => {
  w = await startWorld({}, 92_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("connecting a token", () => {
  it("refuses a token that cannot manage bids, says why, and creates nothing", async () => {
    const token = "TOKEN-NOSCOPE-SECRET-aaaaaaaaaaaaaaaa";
    w.fln.addToken(token, { id: 3003, jobs: [] });
    w.fln.noBidScope.add(token);
    await expect(accounts().connect(w.userId, { token })).rejects.toBeInstanceOf(ValidationError);
    expect(await count("SELECT count(*) n FROM freelancer_accounts WHERE freelancer_user_id = 3003")).toBe(0);

    const res = await w.api.post("/api/v1/accounts").send({ token });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("cannot manage bids");
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it("checks the permission with the cheapest bid-list call, and lets a token that has it through", async () => {
    const token = "TOKEN-SCOPED-SECRET-bbbbbbbbbbbbbbbb";
    w.fln.addToken(token, { id: 3004, jobs: [] });
    w.fln.reset();
    const view = await accounts().connect(w.userId, { token, label: "scoped" });
    expect(view.freelancerUserId).toBe(3004);
    expect(w.fln.callsTo(/projects\/0\.1\/bids/).map((c) => c.params)).toEqual([{ bidders: [3004], limit: 1 }]);
  });

  it("counts a token's life from the day it was generated, not the day it was entered", async () => {
    const token = "TOKEN-DATED-SECRET-cccccccccccccccc";
    w.fln.addToken(token, { id: 4004, jobs: [] });
    const generated = new Date(w.clock.ms - 10 * DAY);
    const view = await accounts().connect(w.userId, { token, label: "dated", generatedAt: generated });
    const row = await one<{ expires_at: Date }>("SELECT expires_at FROM account_tokens WHERE account_id = $1 AND revoked_at IS NULL", [view.id]);
    expect(row.expires_at.getTime()).toBe(generated.getTime() + 30 * DAY);
    expect(view.token).toMatchObject({ daysLeft: 20, expired: false });
  });

  it("without a generation date the token is assumed to be new", async () => {
    const token = "TOKEN-UNDATED-SECRET-dddddddddddddd";
    w.fln.addToken(token, { id: 4005, jobs: [] });
    const view = await accounts().connect(w.userId, { token, label: "undated" });
    expect(view.token).toMatchObject({ daysLeft: 30 });
  });

  it("refuses a token generated more than its lifetime ago, or in the future, before talking to Freelancer", async () => {
    const token = "TOKEN-OLD-SECRET-eeeeeeeeeeeeeeeeeeeee";
    w.fln.addToken(token, { id: 5005, jobs: [] });
    w.fln.reset();
    await expect(accounts().connect(w.userId, { token, generatedAt: new Date(w.clock.ms - 31 * DAY) })).rejects.toBeInstanceOf(ValidationError);
    await expect(accounts().connect(w.userId, { token, generatedAt: new Date(w.clock.ms + 2 * DAY) })).rejects.toBeInstanceOf(ValidationError);
    expect(w.fln.calls).toHaveLength(0);
    expect(await count("SELECT count(*) n FROM freelancer_accounts WHERE freelancer_user_id = 5005")).toBe(0);
  });

  it("accepts the date over the API when a token is replaced, and refuses a date that is not one", async () => {
    const ok = await w.api.put(`${A()}/token`).send({ token: TOKEN_A, tokenGeneratedAt: "2026-11-20" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.token).toMatchObject({ expiresAt: "2026-12-20T00:00:00.000Z", daysLeft: 26 });
    expect((await w.api.put(`${A()}/token`).send({ token: TOKEN_A, tokenGeneratedAt: "20-11-2026" })).status).toBe(400);
    expect((await w.api.put(`${A()}/token`).send({ token: TOKEN_A, tokenGeneratedAt: "2026-11-20T10:00:00+05:00" })).status).toBe(200);
  });
});

describe("what Freelancer says about the account", () => {
  it("reads the bids left on the plan with the four allowed projections, and keeps only the figures", async () => {
    standing().standing = { bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 };
    w.fln.reset();
    const row = await accounts().syncStanding(w.accountId);
    expect(row).toMatchObject({ bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limitedAccount: false, sanctions: 0 });
    expect(w.fln.callsTo(/users\/0\.1\/self/).map((c) => c.params)).toEqual([{ membership_details: true, balance_details: true, limited_account: true, sanction_details: true }]);
    const stored = await one<Record<string, unknown>>("SELECT * FROM account_standing WHERE account_id = $1", [w.accountId]);
    expect(Object.keys(stored).sort()).toEqual(["account_id", "bid_limit", "bids_remaining", "limited_account", "membership", "sanctions", "synced_at"]);
    expect(JSON.stringify(stored)).not.toMatch(/12\.5|private@example|personal-username/); // no balances, no personal data
  });

  it("the allowance shows Freelancer's own count while it is fresh, and falls back to the local count when it goes stale", async () => {
    const fresh = await w.api.get(`${A()}/bids/allowance`);
    expect(fresh.body.data).toMatchObject({ source: "freelancer", remaining: 1303, limit: 1500, used: 197 });
    expect(typeof fresh.body.data.syncedAt).toBe("string");

    w.clock.ms += 3 * 3_600_000; // the quarter-hourly read has failed for three hours
    const stale = await w.api.get(`${A()}/bids/allowance`);
    expect(stale.body.data).toMatchObject({ source: "local", syncedAt: null, remaining: null }); // no local allowance is configured on this account

    await accounts().syncStanding(w.accountId);
    expect((await w.api.get(`${A()}/bids/allowance`)).body.data.source).toBe("freelancer");
  });

  it("a plan with no bids left reads as exactly zero, which is what stops autobid", async () => {
    standing().standing = { bidsRemaining: 0, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 };
    await accounts().syncStanding(w.accountId);
    expect((await w.container.services.bids.allowance((await accounts().findById(w.accountId))!)).remaining).toBe(0);
    standing().standing = { bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 };
    await accounts().syncStanding(w.accountId);
  });

  it("restricts an account Freelancer reports as limited, once", async () => {
    standing().standing = { bidsRemaining: 5, bidLimit: 1500, membership: "premier", limited: true, sanctions: 0 };
    await accounts().syncStanding(w.accountId);
    expect(await status()).toEqual({ status: "restricted", paused_reason: "Freelancer reports this account as limited" });
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'account.restricted'", [w.accountId])).toBe(1);
    await reactivate();
    standing().standing = { bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 };
    await accounts().syncStanding(w.accountId);
    expect((await status()).status).toBe("active");
  });

  it("notes a sanction once, without restricting anything (what a sanction entry means is not documented)", async () => {
    standing().standing = { bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 2 };
    await accounts().syncStanding(w.accountId);
    await accounts().syncStanding(w.accountId);
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'account.sanctions_reported'", [w.accountId])).toBe(1);
    expect((await status()).status).toBe("active");
    standing().standing = { bidsRemaining: 1303, bidLimit: 1500, membership: "premier", limited: false, sanctions: 0 };
  });

  it("reads every account that can bid, and one failure does not stop the others", async () => {
    const result = await accounts().syncAllStandings();
    expect(result.accounts).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);
  });
});

describe("an account Freelancer refuses (suspended)", () => {
  it("is restricted when its reads are refused with 403 again and again, and not before", async () => {
    await clearLimiter();
    w.fln.suspended.add(TOKEN_A);
    const reader = await accounts().readerFor(w.accountId);
    const read = () => reader.get("/api/users/0.1/self/").catch((e: unknown) => e);
    const first = (await read()) as { status?: number };
    expect(first.status).toBe(403);
    await read();
    expect((await status()).status).toBe("active"); // two refusals can be a fluke
    await read();
    const after = await status();
    expect(after.status).toBe("restricted");
    expect(after.paused_reason).toContain("403");
    w.fln.suspended.delete(TOKEN_A);
    await reactivate();
    await clearLimiter();
  });
});

describe("bids that vanished from Freelancer", () => {
  const minutesAgo = (m: number) => new Date(w.clock.ms - m * 60_000);
  const seconds = (m: number) => Math.floor(minutesAgo(m).getTime() / 1000);
  const insertPlaced = (projectId: number, bidId: number, minutes: number) =>
    w.pool.query(
      `INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, freelancer_bid_id, placed_at, created_at)
       VALUES ($1, $2, 't', $3, 'USD', 'quick', 'basic', 10, 3, 'x', 'placed', $4, $3, $3)`,
      [w.accountId, projectId, minutesAgo(minutes), bidId],
    );
  const listed = (id: number, projectId: number, minutes: number, retracted = false) => ({ id, bidder_id: 1001, project_id: projectId, retracted, amount: 10, period: 3, description: "x", time_submitted: seconds(minutes), sealed: false });
  const importMine = async () => w.container.services.externalBids.importFor((await accounts().findById(w.accountId))!);
  const vanishedAt = async (bidId: number) => (await one<{ vanished_at: Date | null }>("SELECT vanished_at FROM bids WHERE freelancer_bid_id = $1", [bidId])).vanished_at;

  it("marks a placed bid Freelancer no longer lists, leaves the others alone, and says so in the activity log", async () => {
    await insertPlaced(92_100_001, 7001, 120); // still listed
    await insertPlaced(92_100_002, 7002, 120); // gone: its project was deleted
    await insertPlaced(92_100_003, 7003, 5); // too new to judge
    await insertPlaced(92_100_004, 7004, 120); // withdrawn by the bidder: still exists
    w.fln.myBids = [listed(7001, 92_100_001, 120), listed(7004, 92_100_004, 120, true)];
    w.fln.myBidProjects = {};

    expect(await importMine()).toMatchObject({ vanished: 1, malformed: 0 });
    expect(await vanishedAt(7002)).toBeInstanceOf(Date);
    expect(await vanishedAt(7001)).toBeNull();
    expect(await vanishedAt(7003)).toBeNull();
    expect(await vanishedAt(7004)).toBeNull();
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'bid.vanished' AND details->>'freelancerBidId' = '7002'", [w.accountId])).toBe(1);
    // The bid stays in the history as placed, and the history says it vanished.
    const history = await w.api.get(`${A()}/bids`);
    expect(history.body.data.find((b: { freelancerBidId: number }) => b.freelancerBidId === 7002)).toMatchObject({ status: "placed", vanishedAt: expect.any(String) });
    expect(history.body.data.find((b: { freelancerBidId: number }) => b.freelancerBidId === 7001)).toMatchObject({ vanishedAt: null });
    // The history names what became of each bid: gone, retracted by the bidder, or still standing.
    const stateOf = (bidId: number) => history.body.data.find((b: { freelancerBidId: number }) => b.freelancerBidId === bidId)?.state;
    expect([stateOf(7001), stateOf(7002), stateOf(7003), stateOf(7004)]).toEqual(["placed", "vanished", "placed", "withdrawn"]);
    expect((await one<{ withdrawn_at: Date | null }>("SELECT withdrawn_at FROM bids WHERE freelancer_bid_id = 7004")).withdrawn_at).toBeInstanceOf(Date);
    expect((await one<{ withdrawn_at: Date | null }>("SELECT withdrawn_at FROM bids WHERE freelancer_bid_id = 7001")).withdrawn_at).toBeNull();
  });

  it("does not mark it again, and clears the mark if the bid is listed again", async () => {
    expect(await importMine()).toMatchObject({ vanished: 0 });
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'bid.vanished'", [w.accountId])).toBe(1);
    w.fln.myBids = [listed(7001, 92_100_001, 120), listed(7002, 92_100_002, 120), listed(7004, 92_100_004, 120, true)];
    await importMine();
    expect(await vanishedAt(7002)).toBeNull();
  });

  it("judges nothing when an entry of the list could not be read, because it might have been one of ours", async () => {
    await insertPlaced(92_100_005, 7005, 120);
    const base = [listed(7001, 92_100_001, 120), listed(7002, 92_100_002, 120), listed(7004, 92_100_004, 120, true)];
    w.fln.myBids = [...base, "junk"];
    expect(await importMine()).toMatchObject({ vanished: 0, malformed: 1 });
    expect(await vanishedAt(7005)).toBeNull();
    w.fln.myBids = base;
    expect(await importMine()).toMatchObject({ vanished: 1, malformed: 0 });
    expect(await vanishedAt(7005)).toBeInstanceOf(Date);
    w.fln.myBids = [];
  });
});

describe("the search", () => {
  const settings = () => w.container.ingestSettings;
  const searchCalls = () => w.fln.callsTo(/projects\/0\.1\/projects\/active\/$/);
  const lastRun = () => one<{ returned: number; outcome: string }>("SELECT returned, outcome FROM poll_runs ORDER BY id DESC LIMIT 1");
  const results = (n: number, from: number) => Array.from({ length: n }, (_, i) => rawProject({ id: from + i, time_submitted: Math.floor(w.clock.ms / 1000) - 60 }));

  it("asks only for projects updated within the age a project is still worth a bid, and for no particular type by default", async () => {
    w.fln.searchResults = [];
    w.fln.reset();
    w.clock.ms += 15_000;
    await w.container.services.ingest.pollOnce();
    const params = searchCalls().at(-1)?.params ?? {};
    expect(params["from_time"]).toBe(Math.floor((w.clock.ms - (settings().maxProjectAgeSeconds + 60) * 1000) / 1000));
    expect("project_types" in params).toBe(false);
    expect("offset" in params).toBe(false);
  });

  it("reads the next pages while a page comes back full, and records every project it found", async () => {
    const limit = settings().searchLimit;
    w.fln.searchResults = results(limit * 2 + 20, 92_200_000);
    w.fln.reset();
    w.clock.ms += 15_000;
    await w.container.services.ingest.pollOnce();
    expect(searchCalls().map((c) => c.params?.["offset"])).toEqual([undefined, limit, limit * 2]);
    expect(await lastRun()).toMatchObject({ outcome: "ok", returned: limit * 2 + 20 });
  });

  it("stops at its page limit, however many projects match, and still finishes the poll", async () => {
    const limit = settings().searchLimit;
    const pages = settings().searchMaxPages ?? 1;
    w.fln.searchResults = results(limit * (pages + 2), 92_300_000);
    w.fln.reset();
    w.clock.ms += 15_000;
    await w.container.services.ingest.pollOnce();
    expect(searchCalls()).toHaveLength(pages);
    expect(await lastRun()).toMatchObject({ outcome: "ok", returned: limit * pages });
    w.fln.searchResults = [];
  });
});

describe("the rate budget learns from the limits Freelancer publishes", () => {
  const redis = () => w.container.redis;
  const windows = async (budget: RateBudget, bucket: "bids" | "catalog" | "search_details") => (await budget.effective(bucket)).map((x) => [x.windowSeconds, x.max]);
  const learning = (prefix: string, rememberMs = 60_000) => new RateBudget(redis(), FLN_RATE_LIMITS, prefix, { learn: true, cacheMs: 0, rememberMs });

  it("keeps the configured limits until Freelancer publishes something, and agrees with the published ones seen live", async () => {
    const budget = learning("bp:t1:");
    expect(await windows(budget, "bids")).toEqual([[3600, 400]]);
    await budget.observe("search_details", [{ windowSeconds: 60, max: 200 }, { windowSeconds: 3600, max: 1000 }]);
    await budget.observe("bids", [{ windowSeconds: 60, max: 5000 }, { windowSeconds: 3600, max: 500 }]);
    expect(await windows(budget, "search_details")).toEqual([[60, 160], [3600, 800]]); // 80% of what is published
    expect(await windows(budget, "bids")).toEqual([[3600, 400]]); // the 60-second figure is not a window this bucket enforces
  });

  it("tightens a bucket when Freelancer publishes less, and refuses calls at the tighter limit", async () => {
    const budget = learning("bp:t2:");
    await budget.observe("bids", [{ windowSeconds: 3600, max: 10 }]);
    expect(await windows(budget, "bids")).toEqual([[3600, 8]]);
    const results: boolean[] = [];
    for (let i = 0; i < 9; i++) results.push((await budget.acquire("token-1", "bids")).allowed);
    expect(results).toEqual([true, true, true, true, true, true, true, true, false]);
  });

  it("never loosens a bucket beyond what was measured, and keeps the stricter of two endpoints that share it", async () => {
    const budget = learning("bp:t3:");
    await budget.observe("catalog", [{ windowSeconds: 60, max: 50 }, { windowSeconds: 3600, max: 500 }]);
    expect(await windows(budget, "catalog")).toEqual([[60, 20], [3600, 100]]); // our own lower cap stays
    await budget.observe("bids", [{ windowSeconds: 3600, max: 200 }]);
    await budget.observe("bids", [{ windowSeconds: 3600, max: 500 }]); // another endpoint of the bucket, looser, soon after
    expect(await windows(budget, "bids")).toEqual([[3600, 160]]);
  });

  it("follows a limit that really was raised, once the lower one has not been seen for a while", async () => {
    const budget = learning("bp:t4:", 30);
    await budget.observe("bids", [{ windowSeconds: 3600, max: 200 }]);
    expect(await windows(budget, "bids")).toEqual([[3600, 160]]);
    await sleep(70);
    await budget.observe("bids", [{ windowSeconds: 3600, max: 1000 }]);
    expect(await windows(budget, "bids")).toEqual([[3600, 400]]); // back to the measured limit, never beyond it
  });

  it("a budget that is not asked to learn ignores what is published", async () => {
    const budget = new RateBudget(redis(), FLN_RATE_LIMITS, "bp:t5:");
    await budget.observe("bids", [{ windowSeconds: 3600, max: 1 }]);
    expect(await windows(budget, "bids")).toEqual([[3600, 400]]);
  });
});
