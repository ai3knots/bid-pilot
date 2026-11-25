import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { LocalRateLimitError } from "../../src/infra/freelancer/rateLimited.js";
import type { WouldBidEvent } from "../../src/modules/ingest/index.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { defaultFilters } from "../helpers/factories.js";
import { FakeFreelancer } from "../helpers/fakeFreelancer.js";
import { rawDetails, rawProject, type RawDetailsOptions, type RawProjectOptions } from "../helpers/rawApi.js";

const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
const TOKEN_A2 = "TOKEN-A2-SECRET-9a8b7c6d5e4f3a2b";
const TOKEN_B = "TOKEN-B-SECRET-1c2d3e4f5a6b7c8d";
const PASSWORD = "correct horse battery staple";

const clock = { ms: Date.parse("2026-11-24T12:00:00.000Z") };
const secondsAgo = (s: number) => Math.floor((clock.ms - s * 1000) / 1000);
const advance = (seconds: number) => void (clock.ms += seconds * 1000);

let infra: TestInfra;
let container: Container;
let pool: pg.Pool;
let userId: number;
let accountA: number;
let accountB: number;
const fln = new FakeFreelancer();
const log = captureLogger("debug");
const events: WouldBidEvent[] = [];

let nextId = 41_000_000;
/** Adds a project to the fake search results, and optionally its details. Returns the Freelancer project id. */
function add(opts: { ago?: number; project?: Partial<RawProjectOptions>; details?: RawDetailsOptions | null } = {}): number {
  const id = nextId++;
  fln.searchResults.unshift(rawProject({ id, time_submitted: secondsAgo(opts.ago ?? 60), ...opts.project }));
  if (opts.details !== null) fln.details.set(id, rawDetails(id, opts.details ?? {}));
  return id;
}

async function decisions(freelancerId: number): Promise<Record<number, { decision: string; stage: number; codes: string[] }>> {
  const { rows } = await pool.query<{ account_id: string; decision: string; stage: number; reasons: { code: string }[] }>(
    "SELECT e.account_id, e.decision, e.stage, e.reasons FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1",
    [freelancerId],
  );
  return Object.fromEntries(rows.map((r) => [Number(r.account_id), { decision: r.decision, stage: r.stage, codes: r.reasons.map((x) => x.code) }]));
}
const count = async (sql: string, params: unknown[] = []) => Number((await pool.query<{ n: string }>(sql, params)).rows[0]?.n);
const lastRun = async () => (await pool.query("SELECT * FROM poll_runs ORDER BY id DESC LIMIT 1")).rows[0];

beforeAll(async () => {
  infra = await startInfra();
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  fln.addToken(TOKEN_A, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  fln.addToken(TOKEN_A2, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  fln.addToken(TOKEN_B, { id: 2002, jobs: [{ id: 3, name: "PHP" }, { id: 21, name: "Go" }] });
  container = createContainer(infra.env, "test", {
    logger: log.logger,
    readers: fln.factory,
    now: () => new Date(clock.ms),
    listener: { onWouldBid: (e) => (events.push(...e), Promise.resolve()) },
  });
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 2 });
  const s = container.services;
  userId = (await s.users.create({ email: "admin@example.com", password: PASSWORD, role: "admin" })).id;
  accountA = (await s.accounts.connect(userId, { token: TOKEN_A, label: "A" })).id;
  accountB = (await s.accounts.connect(userId, { token: TOKEN_B, label: "B" })).id;
  // B is pickier: a higher budget floor and verified email. A keeps the defaults.
  await s.filters.replace(userId, accountB, "bid", { ...defaultFilters(), minFixedUsd: 500, requireEmailVerified: true });
  fln.reset();
}, 240_000);

afterAll(async () => {
  await pool.end();
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

describe("a cold start", () => {
  it("stores old projects quietly, evaluates only fresh ones, and makes one shared details call", async () => {
    const old = [add({ ago: 7200, details: null }), add({ ago: 7300, details: null }), add({ ago: 7400, details: null })];
    const p1 = add({ ago: 60, project: { jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }] } });

    const summary = await container.services.ingest.pollOnce();

    expect(summary).toMatchObject({ outcome: "ok", accountId: accountA, returned: 4, newProjects: 4, staleProjects: 3, evaluations: 2, wouldBid: 2, pending: 0 });
    expect(await count("SELECT count(*) n FROM projects")).toBe(4);
    expect(await count("SELECT count(*) n FROM projects WHERE stale")).toBe(3);
    expect(await count("SELECT count(*) n FROM project_evaluations")).toBe(2);
    for (const id of old) expect(await decisions(id)).toEqual({});

    // One search over the union of both accounts' skills, with the first account's token; one details call for the one survivor.
    const searches = fln.callsTo(/active\/$/);
    expect(searches).toHaveLength(1);
    expect(searches[0]).toMatchObject({ token: TOKEN_A, params: { jobs: [3, 9, 14, 21], limit: 50 } });
    const details = fln.callsTo(/projects\/$/);
    expect(details).toHaveLength(1);
    expect(details[0]?.params).toMatchObject({ projects: [p1], owner_info: true, upgrade_details: true });

    const d = await decisions(p1);
    expect(d[accountA]).toEqual({ decision: "would_bid", stage: 2, codes: [] });
    expect(d[accountB]).toEqual({ decision: "would_bid", stage: 2, codes: [] });
    expect(events.map((e) => e.accountId).sort()).toEqual([accountA, accountB].sort());
    expect(events[0]).toMatchObject({ freelancerProjectId: p1 });

    // Client data stored minimally; the first poll never claims a detection latency.
    const client = (await pool.query("SELECT * FROM project_client_info")).rows;
    expect(client).toHaveLength(1);
    expect(client[0]).toMatchObject({ country_code: "US", country_name: "United States", city: "Somewhere", payment_verified: true });
    // The city is kept on purpose (shown beside the flag); a name, username or address never is.
    expect(Object.keys(client[0]).join(",")).not.toMatch(/name_|username|email_address|display/);
    expect((await pool.query("SELECT detection_lag_seconds FROM projects WHERE freelancer_project_id = $1", [p1])).rows[0].detection_lag_seconds).toBeNull();

    const run = await lastRun();
    expect(run).toMatchObject({ outcome: "ok", account_id: String(accountA), returned: 4, new_projects: 4, stale_projects: 3, evaluations: 2, would_bid: 2, rate_remaining: 199 });
  });

  it("a second poll with the same results changes nothing and spends no details call", async () => {
    fln.reset();
    events.length = 0;
    const before = await count("SELECT count(*) n FROM project_evaluations");
    const summary = await container.services.ingest.pollOnce();
    expect(summary).toMatchObject({ newProjects: 0, evaluations: 0, wouldBid: 0 });
    expect(await count("SELECT count(*) n FROM project_evaluations")).toBe(before);
    expect(fln.callsTo(/projects\/$/)).toHaveLength(0);
    expect(events).toEqual([]);
  });
});

describe("detection latency", () => {
  it("is measured only for projects posted while we were watching", async () => {
    advance(15);
    const posted = add({ ago: 10 }); // posted after the previous poll started: a real latency of 10 s
    const earlier = add({ ago: 40 }); // posted before the previous poll started: we simply were not looking yet
    await container.services.ingest.pollOnce();
    const lag = async (id: number) => (await pool.query("SELECT detection_lag_seconds l FROM projects WHERE freelancer_project_id = $1", [id])).rows[0].l as number | null;
    expect(await lag(posted)).toBe(10);
    expect(await lag(earlier)).toBeNull();
  });
});

describe("one details call, a decision per account", () => {
  it("applies each account's own skills and filters", async () => {
    advance(15);
    fln.reset();
    events.length = 0;
    const cheap = add({ project: { budget: { minimum: 100, maximum: 200 } } }); // A: fine (min 30). B: below its 500 floor.
    const unverified = add({ details: { status: { email_verified: false } } }); // A: fine. B requires email.
    const preferredOnly = add({ project: { upgrades: { pf_only: false } }, details: { upgrades: { pf_only: true } } }); // search says no, details say yes
    const goOnly = add({ project: { jobs: [{ id: 21, name: "Go" }] } }); // only B has this skill

    await container.services.ingest.pollOnce();

    expect(await decisions(cheap)).toEqual({
      [accountA]: { decision: "would_bid", stage: 2, codes: [] },
      [accountB]: { decision: "skip", stage: 1, codes: ["BUDGET_TOO_LOW"] },
    });
    expect(await decisions(unverified)).toEqual({
      [accountA]: { decision: "would_bid", stage: 2, codes: [] },
      [accountB]: { decision: "skip", stage: 2, codes: ["EMAIL_NOT_VERIFIED"] },
    });
    expect(await decisions(preferredOnly)).toEqual({
      [accountA]: { decision: "skip", stage: 2, codes: ["PREFERRED_ONLY"] },
      [accountB]: { decision: "skip", stage: 2, codes: ["PREFERRED_ONLY"] },
    });
    expect(await decisions(goOnly)).toEqual({
      [accountA]: { decision: "skip", stage: 1, codes: ["NO_MATCHING_SKILL"] },
      [accountB]: { decision: "would_bid", stage: 2, codes: [] },
    });

    // All four projects went through ONE details call, though the accounts decided differently.
    const details = fln.callsTo(/projects\/$/);
    expect(details).toHaveLength(1);
    expect((details[0]?.params?.["projects"] as number[]).sort()).toEqual([cheap, unverified, preferredOnly, goOnly].sort());
    expect(events.map((e) => `${e.accountId}:${e.freelancerProjectId}`).sort()).toEqual([`${accountA}:${cheap}`, `${accountA}:${unverified}`, `${accountB}:${goOnly}`].sort());
  });
});

describe("failures never lose a project", () => {
  it("a failed details call leaves the evaluations pending and the next poll finishes them", async () => {
    advance(15);
    const id = add({});
    fln.failDetailsTimes = 1;
    await expect(container.services.ingest.pollOnce()).rejects.toBeInstanceOf(FlnError);
    expect(await lastRun()).toMatchObject({ outcome: "error", error_code: "HTTP_500", new_projects: 1, evaluations: 2, pending: 2 });
    expect((await decisions(id))[accountA]?.decision).toBe("pending");
    expect(await count("SELECT count(*) n FROM projects WHERE freelancer_project_id = $1", [id])).toBe(1);

    advance(15);
    const summary = await container.services.ingest.pollOnce();
    expect(summary).toMatchObject({ newProjects: 0, wouldBid: 2, pending: 0 });
    expect((await decisions(id))[accountA]?.decision).toBe("would_bid");
    expect(await count("SELECT count(*) n FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1", [id])).toBe(2);
  });

  it("a project whose details never arrive is closed once it is too old, not retried forever", async () => {
    advance(15);
    const id = add({ details: null });
    await container.services.ingest.pollOnce();
    expect((await decisions(id))[accountA]?.decision).toBe("pending");
    expect(await lastRun()).toMatchObject({ pending: 2 });

    advance(901);
    await container.services.ingest.pollOnce();
    expect((await decisions(id))[accountA]).toEqual({ decision: "skip", stage: 1, codes: ["EXPIRED_BEFORE_DETAILS"] });
    expect(await lastRun()).toMatchObject({ pending: 0 });
  });
});

describe("who is evaluated", () => {
  it("a paused account gets no evaluations, and gets them again when resumed", async () => {
    advance(15);
    await container.services.accounts.update(userId, accountB, { status: "paused" });
    const while_paused = add({});
    await container.services.ingest.pollOnce();
    expect(Object.keys(await decisions(while_paused))).toEqual([String(accountA)]);

    await container.services.accounts.update(userId, accountB, { status: "active" });
    advance(15);
    const after = add({});
    await container.services.ingest.pollOnce();
    expect(Object.keys(await decisions(after)).sort()).toEqual([String(accountA), String(accountB)].sort());
  });

  it("an excluded skill skips the project, and the feed hides it unless the account asks to see it", async () => {
    advance(15);
    await container.services.skills.add(accountA, { skillId: 77, name: "Shopify", state: "excluded" });
    const id = add({ project: { jobs: [{ id: 3, name: "PHP" }, { id: 77, name: "Shopify" }] } });
    await container.services.ingest.pollOnce();
    expect((await decisions(id))[accountA]).toEqual({ decision: "skip", stage: 1, codes: ["EXCLUDED_SKILL"] });
    expect((await decisions(id))[accountB]?.decision).toBe("would_bid");

    const feed = async (account: number, query = "") => {
      const agent = request.agent(createApp(container, buildApiRouter(container)));
      await agent.post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
      return (await agent.get(`/api/v1/accounts/${account}/projects${query}`)).body.data as { freelancerProjectId: number; reasons: { code: string }[] }[];
    };
    expect((await feed(accountA, "?limit=100")).map((p) => p.freelancerProjectId)).not.toContain(id);
    await container.services.accounts.update(userId, accountA, { showExcludedSkillsInSearch: true });
    const shown = (await feed(accountA, "?limit=100")).find((p) => p.freelancerProjectId === id);
    expect(shown?.reasons.map((r) => r.code)).toEqual(["EXCLUDED_SKILL"]);
    await container.services.accounts.update(userId, accountA, { showExcludedSkillsInSearch: false });
  });

  it("with the first account's token expired, the next account polls and only it is evaluated", async () => {
    advance(15);
    await pool.query("UPDATE account_tokens SET expires_at = $1 WHERE account_id = $2 AND revoked_at IS NULL", [new Date(clock.ms - 86_400_000), accountA]);
    fln.reset();
    const id = add({});
    const summary = await container.services.ingest.pollOnce();
    expect(summary.accountId).toBe(accountB);
    expect(fln.callsTo(/active\/$/)[0]?.token).toBe(TOKEN_B);
    expect(Object.keys(await decisions(id))).toEqual([String(accountB)]);
    // Put A back with a fresh token.
    await container.services.accounts.replaceToken(userId, accountA, TOKEN_A2);
  });

  it("does nothing, and calls nothing, when no account is active", async () => {
    advance(15);
    fln.reset();
    await container.services.accounts.update(userId, accountA, { status: "paused" });
    await container.services.accounts.update(userId, accountB, { status: "paused" });
    const summary = await container.services.ingest.pollOnce();
    expect(summary.outcome).toBe("idle");
    expect(fln.calls).toHaveLength(0);
    expect(await lastRun()).toMatchObject({ outcome: "idle" });
    await container.services.accounts.update(userId, accountA, { status: "active" });
    await container.services.accounts.update(userId, accountB, { status: "active" });
  });
});

describe("the project feed", () => {
  const agent = () => request.agent(createApp(container, buildApiRouter(container)));
  let a: ReturnType<typeof agent>;

  type Item = { id: number; freelancerProjectId: number; decision: string; reasons: unknown[]; client: { country: string } | null };
  const page = async (query: string) => (await a.get(`/api/v1/accounts/${accountA}/projects${query}`)) as { status: number; body: { data: Item[]; meta: { nextCursor: string | null } } };

  beforeAll(async () => {
    a = agent();
    await a.post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
  });

  it("lists newest first with the decision, the reasons and the client summary", async () => {
    const res = await page("?limit=100");
    expect(res.status).toBe(200);
    const items = res.body.data;
    expect(items.length).toBeGreaterThan(5);
    const posted = await pool.query<{ id: string; posted_at: Date }>("SELECT id, posted_at FROM projects WHERE id = ANY($1)", [items.map((i) => i.id)]);
    const order = items.map((i) => posted.rows.find((r) => Number(r.id) === i.id)!.posted_at.getTime());
    expect(order).toEqual([...order].sort((x, y) => y - x));
    const wouldBid = items.find((i) => i.decision === "would_bid");
    expect(wouldBid?.client?.country).toBe("US");
    expect(JSON.stringify(items)).not.toMatch(/owner|username|payload|seo_url|pool_ids/);
  });

  it("pages with a keyset cursor: no duplicates, no gaps, even while new projects arrive", async () => {
    const all = (await page("?limit=100")).body.data.map((i) => i.id);
    const first = await page("?limit=3");
    expect(first.body.data).toHaveLength(3);
    expect(first.body.meta.nextCursor).toBeTruthy();

    // A newer project arrives between page one and page two.
    advance(15);
    add({});
    await container.services.ingest.pollOnce();

    const seen = [...first.body.data.map((i) => i.id)];
    let cursor = first.body.meta.nextCursor;
    while (cursor) {
      const next = await page(`?limit=3&cursor=${cursor}`);
      seen.push(...next.body.data.map((i) => i.id));
      cursor = next.body.meta.nextCursor;
    }
    expect(seen).toEqual(all); // exactly the original list, in order: the new arrival did not shift anything
  });

  it("filters by decision and rejects bad parameters", async () => {
    const res = await page("?decision=would_bid&limit=100");
    expect(res.body.data.every((i) => i.decision === "would_bid")).toBe(true);
    expect((await page("?decision=maybe")).status).toBe(400);
    expect((await page("?limit=1000")).status).toBe(400);
    expect((await page("?cursor=garbage")).status).toBe(400);
  });

  it("shows each account its own decisions, and nobody else's", async () => {
    const mine = (await page("?limit=100")).body.data.map((i) => i.freelancerProjectId);
    const theirs = (await a.get(`/api/v1/accounts/${accountB}/projects?limit=100`)).body.data.map((i: Item) => i.freelancerProjectId);
    expect(mine).not.toEqual(theirs);
    await container.services.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" });
    const other = agent();
    await other.post("/api/v1/auth/login").send({ email: "other@example.com", password: PASSWORD });
    expect((await other.get(`/api/v1/accounts/${accountA}/projects`)).status).toBe(404);
    expect((await request(createApp(container, buildApiRouter(container))).get(`/api/v1/accounts/${accountA}/projects`)).status).toBe(401);
  });
});

describe("limits, upkeep and secrecy", () => {
  it("stops polling, and sends nothing, when our own rate budget is used up", async () => {
    advance(15);
    fln.reset();
    for (let i = 0; i < 400; i++) if (!(await container.rateBudget.acquire(`account:${accountA}`, "search_details")).allowed) break;
    await expect(container.services.ingest.pollOnce()).rejects.toBeInstanceOf(LocalRateLimitError);
    expect(fln.callsTo(/projects\//)).toHaveLength(0);
    expect(await lastRun()).toMatchObject({ outcome: "throttled", error_code: "LOCAL_RATE_LIMIT" });
    await container.redis.del(...(await container.redis.keys("bp:rate:*")));
  });

  it("housekeeping deletes old projects together with their evaluations and client data", async () => {
    const victim = (await pool.query<{ id: string }>("SELECT p.id FROM projects p JOIN project_client_info c ON c.project_id = p.id LIMIT 1")).rows[0]?.id;
    await pool.query("UPDATE projects SET first_seen_at = $1 WHERE id = $2 OR stale", [new Date(clock.ms - 10 * 86_400_000), victim]);
    const evalsBefore = await count("SELECT count(*) n FROM project_evaluations WHERE project_id = $1", [victim]);
    expect(evalsBefore).toBeGreaterThan(0);
    const removed = await container.services.ingest.housekeeping();
    expect(removed.projects).toBeGreaterThanOrEqual(4);
    expect(await count("SELECT count(*) n FROM project_evaluations WHERE project_id = $1", [victim])).toBe(0);
    expect(await count("SELECT count(*) n FROM project_client_info WHERE project_id = $1", [victim])).toBe(0);
    expect(await count("SELECT count(*) n FROM projects WHERE stale")).toBe(0);
  });

  it("records every poll, newest first, with failures kept", async () => {
    const runs = await container.services.ingest.recentRuns(100);
    expect(runs.length).toBeGreaterThan(10);
    expect(runs.map((r) => r.outcome)).toEqual(expect.arrayContaining(["ok", "error", "idle", "throttled"]));
    const times = runs.map((r) => r.startedAt.getTime());
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });

  it("logs matches with a sanitised title, and never a token, a client detail or a description", async () => {
    advance(15);
    add({ project: { title: "Evil\u001b[31m title\nwith\tcontrol chars " + "x".repeat(200) } });
    await container.services.ingest.pollOnce();
    const text = log.text();
    const matched = log.lines().filter((l) => l["msg"] === "project matched");
    expect(matched.length).toBeGreaterThan(3);
    const evil = matched.find((l) => String(l["title"]).startsWith("Evil"));
    expect(evil?.["title"]).toMatch(/^Evil \[31m title with control chars x+$/);
    expect(String(evil?.["title"]).length).toBeLessThanOrEqual(70);
    for (const secret of [TOKEN_A, TOKEN_A2, TOKEN_B, PASSWORD, "personal-username", "private@example.com", "A description written by a stranger"]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});
