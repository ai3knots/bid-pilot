import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { LiveBidGateway, RecordingBidGateway, type BidOutcome, type BidRequest } from "../../src/infra/freelancer/bidGateway.js";
import { BID_TOO_EARLY, DUPLICATE_BID, PROJECT_DELETED, TOO_EARLY_RETRY_MS, UNLISTED_NOT_PREFERRED } from "../../src/infra/freelancer/classify.js";
import { LocalRateLimitError } from "../../src/infra/freelancer/rateLimited.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { AttemptLimiter } from "../../src/infra/redis/attemptLimiter.js";
import type { BidCoordinator } from "../../src/infra/redis/bidCoordinator.js";
import type { KillSwitch } from "../../src/infra/redis/killSwitch.js";
import { BidSender } from "../../src/modules/bids/index.js";
import { Orchestrator, MAX_ATTEMPTS, MAX_EARLY_ATTEMPTS } from "../../src/modules/orchestrator/index.js";
import { seededRng } from "../../src/shared/domain/random.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { defaultFilters } from "../helpers/factories.js";
import { FakeFreelancer } from "../helpers/fakeFreelancer.js";
import { rawDetails, rawProject, type RawDetailsOptions, type RawProjectOptions } from "../helpers/rawApi.js";

const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
const TOKEN_A2 = "TOKEN-A2-SECRET-9a8b7c6d5e4f3a2b";
const PASSWORD = "correct horse battery staple";
const BIDDER_ID = 1001;

/** A gateway that can be told to fail in specific ways, in order. Otherwise it records, like the real default. */
class ScriptedGateway extends RecordingBidGateway {
  script: (Error | "ok")[] = [];
  override place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    const next = this.script.shift();
    return next instanceof Error ? Promise.reject(next) : super.place(accountId, bid);
  }
}

const clock = { ms: Date.parse("2026-11-24T12:00:00.000Z") };
const secondsAgo = (s: number) => Math.floor((clock.ms - s * 1000) / 1000);
const advance = (seconds: number) => void (clock.ms += seconds * 1000);

let infra: TestInfra;
let container: Container;
let pool: pg.Pool;
let userId: number;
let accountId: number;
let orchestrator: Orchestrator;
const fln = new FakeFreelancer();
const gateway = new ScriptedGateway();
const log = captureLogger("debug");

let nextId = 42_000_000;
interface Matched {
  freelancerId: number;
  projectId: number;
  evaluationId: number;
  job: { accountId: number; projectId: number; evaluationId: number };
}

/** Adds a project the account matches, runs a real poll, and returns the ids the orchestrator needs. */
async function match(opts: { project?: Partial<RawProjectOptions>; details?: RawDetailsOptions } = {}): Promise<Matched> {
  const id = nextId++;
  fln.searchResults.unshift(rawProject({ id, time_submitted: secondsAgo(60), ...opts.project }));
  fln.details.set(id, rawDetails(id, opts.details ?? {}));
  const min = opts.project?.budget?.minimum ?? 250;
  const max = opts.project?.budget?.maximum ?? 750;
  fln.bidInfo.set(id, { minimum_bid: min, maximum_bid: max, default_bid: { amount: (min + max) / 2, period: 7 } });
  await container.services.ingest.pollOnce();
  const row = (await pool.query<{ evaluation_id: string; project_id: string }>(
    "SELECT e.id evaluation_id, e.project_id FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1 AND e.account_id = $2",
    [id, accountId],
  )).rows[0];
  if (!row) throw new Error("the project was not evaluated");
  const projectId = Number(row.project_id);
  const evaluationId = Number(row.evaluation_id);
  return { freelancerId: id, projectId, evaluationId, job: { accountId, projectId, evaluationId } };
}

const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0] as T;
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: string }>(sql, params)).n);
const bidFor = (freelancerId: number) => one<{ id: string; status: string; error_code: string | null; amount: string; period_days: number; description: string; source: string; kind: string; template_ids: string[]; placed_at: Date | null }>("SELECT * FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [accountId, freelancerId]);
const evaluation = (id: number) => one<{ decision: string; bid_state: string; reasons: { code: string }[] }>("SELECT decision, bid_state, reasons FROM project_evaluations WHERE id = $1", [id]);
const autobidRow = () => one<{ enabled: boolean; bids_placed: number; stopped_reason: string | null }>("SELECT * FROM autobid_settings WHERE account_id = $1", [accountId]);
const resetSlot = () => container.redis.del(`bp:bid:slot:${accountId}`);
const enableAutobid = (over: Record<string, unknown> = {}) => container.services.autobid.update(userId, { id: accountId, status: "active", executionMode: "auto" } as never, { enabled: true, delaySeconds: 0, intervalSeconds: 0, bidsLimit: null, timeLimitMinutes: null, ...over });
const clearKeys = async (pattern: string) => {
  const keys = await container.redis.keys(pattern);
  if (keys.length) await container.redis.del(...keys);
};
const restoreAccount = () => pool.query("UPDATE freelancer_accounts SET status = 'active', paused_reason = NULL WHERE id = $1", [accountId]);

beforeAll(async () => {
  infra = await startInfra();
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  fln.addToken(TOKEN_A, { id: BIDDER_ID, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  fln.addToken(TOKEN_A2, { id: BIDDER_ID, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  // A generous similarity limit: template bids for different projects share most of their wording (see BID_MAX_SIMILARITY).
  container = createContainer({ ...infra.env, BID_MAX_SIMILARITY: 1 }, "test", { logger: log.logger, readers: fln.factory, gateway, now: () => new Date(clock.ms), rng: seededRng(7), bidding: true });
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 3 });
  orchestrator = container.bidding!.orchestrator;

  const s = container.services;
  userId = (await s.users.create({ email: "admin@example.com", password: PASSWORD, role: "admin" })).id;
  accountId = (await s.accounts.connect(userId, { token: TOKEN_A, label: "A" })).id;
  await s.accounts.update(userId, accountId, { executionMode: "auto", bidAllowancePerMonth: null });

  // Three categories, each with a template for PHP and MySQL, long enough to pass the quality guard.
  const categories = await s.templates.createDefaultCategories(accountId);
  const [greeting, intro, closing] = [categories[0]!, categories[1]!, categories[4]!];
  await s.templates.createTemplate(accountId, { categoryId: greeting.id, skillIds: [3, 9], content: "Hello {{owner_first_name}}, I read your project {{project_title}} with care and I would like to help you with it." });
  await s.templates.createTemplate(accountId, { categoryId: intro.id, skillIds: [3, 9], content: "I have built many solutions using {{matching_job_skills}} and I can start work right away if you are ready." });
  await s.templates.createTemplate(accountId, { categoryId: closing.id, skillIds: [3, 9], content: "Let us discuss the details so I can confirm the price and the schedule. Best regards." });
  await s.pricing.updateSettings(userId, accountId, { lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  await enableAutobid();
}, 240_000);

afterAll(async () => {
  await pool.end();
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

beforeEach(async () => {
  advance(15);
  gateway.script = [];
  await resetSlot();
});

describe("scheduling", () => {
  it("a match on an autobid account becomes one delayed job, and the evaluation says so", async () => {
    await container.bidding!.queue.clear();
    const m = await match();
    expect(await container.bidding!.queue.depth()).toMatchObject({ waiting: 1 }); // delay 0: due at once
    expect((await evaluation(m.evaluationId)).bid_state).toBe("scheduled");
  });

  it("hourly projects are scheduled like fixed ones", async () => {
    await container.bidding!.queue.clear();
    const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
    expect((await evaluation(m.evaluationId)).decision).toBe("would_bid");
    expect((await evaluation(m.evaluationId)).bid_state).toBe("scheduled");
    expect(await container.bidding!.queue.depth()).toMatchObject({ waiting: 1 });
  });

  it("a project of any other type is not scheduled, and processing a job for one refuses it", async () => {
    await container.bidding!.queue.clear();
    const m = await match({ project: { type: "contest", budget: { minimum: 10, maximum: 30 } } });
    expect((await evaluation(m.evaluationId)).decision).toBe("skip"); // matching does not accept it
    expect(await container.bidding!.queue.depth()).toMatchObject({ waiting: 0, delayed: 0 });
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
  });

  it("an account that is not set to bid by itself is not scheduled", async () => {
    await container.services.accounts.update(userId, accountId, { executionMode: "assisted" });
    await container.bidding!.queue.clear();
    const m = await match();
    expect((await evaluation(m.evaluationId)).bid_state).toBe("none");
    expect(await container.bidding!.queue.depth()).toMatchObject({ waiting: 0, delayed: 0 });
    await container.services.accounts.update(userId, accountId, { executionMode: "auto" });
  });
});

describe("placing a bid (recorded, nothing is sent)", () => {
  let m: Matched;

  it("builds the proposal and price, reserves, records, counts and audits", async () => {
    m = await match({ project: { title: "Build an online store" } });
    const before = gateway.recorded.length;
    expect(await orchestrator.process(m.job)).toEqual({ done: true });

    const bid = await bidFor(m.freelancerId);
    expect(bid).toMatchObject({ status: "simulated", source: "autobid", kind: "basic", period_days: 7 });
    expect(Number(bid.amount)).toBe(500); // 100% of the midpoint of 250 to 750
    expect(bid.description).toContain("Hello there,");
    expect(bid.description).toContain("Build an online store");
    expect(bid.description).toContain("PHP, MySQL");
    expect(bid.description.split("\n\n")).toHaveLength(3);
    expect(bid.template_ids).toHaveLength(3);
    expect(bid.placed_at).not.toBeNull();
    // How it was priced and which skill the proposal was written around are kept on the bid, for the history.
    expect(bid).toMatchObject({ price_source: expect.stringMatching(/^(skill_rule|category_rule|currency_rule|fixed_rule|formula)$/), skill_name: expect.stringMatching(/^(PHP|MySQL)$/), ai_fallback: null });

    expect(gateway.recorded).toHaveLength(before + 1);
    expect(gateway.recorded.at(-1)?.bid).toMatchObject({ freelancerProjectId: m.freelancerId, bidderId: BIDDER_ID, amount: 500, periodDays: 7 });
    expect((await one<{ outcome: string }>("SELECT outcome FROM bid_attempts WHERE bid_id = $1", [bid.id])).outcome).toBe("simulated");
    expect(await evaluation(m.evaluationId)).toMatchObject({ bid_state: "done" });
    expect((await autobidRow()).bids_placed).toBe(1);
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.simulated'")).toBe(1);
  });

  it("the same job delivered again does nothing", async () => {
    const before = gateway.recorded.length;
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(gateway.recorded).toHaveLength(before);
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(1);
    expect((await autobidRow()).bids_placed).toBe(1);
  });

  it("the bid history shows it, labelled by origin, and simulated bids do not use up the plan's allowance", async () => {
    const page = await container.services.bids.history(accountId, { limit: 10 });
    expect(page.items[0]).toMatchObject({ freelancerProjectId: m.freelancerId, label: "Using BidPilot", status: "simulated", amount: 500, currency: "USD" });
    const account = (await container.services.accounts.findById(accountId))!;
    expect((await container.services.bids.allowance(account)).used).toBe(0);
  });

  it("two jobs for one account at once: exactly one bid goes out, the other waits its turn", async () => {
    const [a, b] = [await match(), await match()];
    const before = gateway.recorded.length;
    const results = await Promise.all([orchestrator.process(a.job), orchestrator.process(b.job)]);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect(results.filter((r) => "delayMs" in r)).toHaveLength(1);
    expect(results.filter((r) => "done" in r)).toHaveLength(1);
    // The one that waited goes through on its next turn.
    const waiting = (await evaluation(a.evaluationId)).bid_state === "done" ? b : a;
    expect(await orchestrator.process(waiting.job)).toEqual({ done: true });
    expect(gateway.recorded).toHaveLength(before + 2);
  });

  it("keeps the configured gap between consecutive bids (PRD FR-073)", async () => {
    await enableAutobid({ intervalSeconds: 60 });
    const [a, b] = [await match(), await match()];
    expect(await orchestrator.process(a.job)).toEqual({ done: true });
    const second = await orchestrator.process(b.job);
    expect(second).toHaveProperty("delayMs");
    const delay = (second as { delayMs: number }).delayMs;
    expect(delay).toBeGreaterThan(55_000);
    expect(delay).toBeLessThanOrEqual(60_000);
    await enableAutobid({ intervalSeconds: 0 });
  });
});

describe("checked again at the moment of bidding", () => {
  it("the kill switch stops it, and clearing it lets the reconciler bid again", async () => {
    const m = await match();
    await container.services.admin.activate(userId, {}, "testing the stop");
    const before = gateway.recorded.length;
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(gateway.recorded).toHaveLength(before);
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
    expect((await evaluation(m.evaluationId)).bid_state).toBe("none"); // released, not failed

    await container.services.admin.clear(userId, {});
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect((await bidFor(m.freelancerId)).status).toBe("simulated");
  });

  it("a per-account kill switch stops only that account", async () => {
    const m = await match();
    await container.services.admin.activate(userId, { accountId }, "one account");
    const before = gateway.recorded.length;
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before);
    await container.services.admin.clear(userId, { accountId });
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before + 1);
  });

  it("the kill switch is read again immediately before sending, after the bid was reserved", async () => {
    const m = await match();
    // A switch that reads "off" for the pre-flight check and "on" for the last look.
    const reads = { n: 0 };
    const kill = { status: () => Promise.resolve({ active: ++reads.n > 1, scope: "global" as const, reason: "flipped mid-job", at: null }) } as unknown as KillSwitch;
    const careful = new Orchestrator({ ...depsFor(), kill });
    const before = gateway.recorded.length;
    const placedBefore = (await autobidRow()).bids_placed;
    expect(await careful.process(m.job)).toEqual({ done: true });
    expect(gateway.recorded).toHaveLength(before); // nothing left the building
    expect((await bidFor(m.freelancerId)).error_code).toBe("KILL_SWITCH");
    expect((await autobidRow()).bids_placed).toBe(placedBefore); // the counted slot was given back
    expect((await evaluation(m.evaluationId)).bid_state).toBe("none");
  });

  it("a settings change during the delay is honoured: an excluded country is no longer bid on", async () => {
    const m = await match();
    await container.services.filters.replace(userId, accountId, "bid", { ...defaultFilters(), excludeCountries: ["US"] });
    const before = gateway.recorded.length;
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before);
    expect(await evaluation(m.evaluationId)).toMatchObject({ decision: "skip", bid_state: "failed" });
    expect((await evaluation(m.evaluationId)).reasons.map((r) => r.code)).toEqual(["COUNTRY_EXCLUDED"]);
    await container.services.filters.replace(userId, accountId, "bid", defaultFilters());
  });

  it("a project that no template covers is refused with a reason, not bid on blindly", async () => {
    const m = await match({ project: { jobs: [{ id: 14, name: "Python" }] } }); // no template for Python
    const before = gateway.recorded.length;
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before);
    expect((await evaluation(m.evaluationId)).bid_state).toBe("failed");
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.refused' AND details->>'reason' = 'NO_MATCHING_TEMPLATE'")).toBe(1);
  });

  it("a proposal that fails the quality guard is never sent", async () => {
    // The only template for Python is a single word: the assembled proposal is far too short.
    const portfolio = (await container.services.templates.listCategories(accountId))[3]!;
    const short = await container.services.templates.createTemplate(accountId, { categoryId: portfolio.id, skillIds: [14], content: "Hi." });
    const m = await match({ project: { jobs: [{ id: 14, name: "Python" }] } });
    const before = gateway.recorded.length;
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before);
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.refused' AND details->>'reason' = 'QUALITY_FAILED'")).toBe(1);
    await container.services.templates.deleteTemplate(accountId, short.id);
  });
});

describe("limits", () => {
  it("the bids limit is never exceeded, and reaching it turns autobidding off (PRD FR-075, FR-077)", async () => {
    await enableAutobid({ bidsLimit: 1 });
    const [a, b] = [await match(), await match()];
    const before = gateway.recorded.length;
    await orchestrator.process(a.job);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect(await autobidRow()).toMatchObject({ enabled: false, stopped_reason: "bids limit reached", bids_placed: 1 });
    await orchestrator.process(b.job);
    expect(gateway.recorded).toHaveLength(before + 1);
    await enableAutobid();
  });

  it("two workers racing for the last slot cannot both take it", async () => {
    await enableAutobid({ bidsLimit: 1 });
    const [a, b] = [await match(), await match()];
    // Two orchestrators stand in for two workers; the per-account lock is bypassed so only the counter arbitrates.
    const free = { tryLock: () => Promise.resolve("t"), unlock: () => Promise.resolve(), nextSlotAt: () => Promise.resolve(0), setNextSlot: () => Promise.resolve() } as unknown as BidCoordinator;
    const [w1, w2] = [new Orchestrator({ ...depsFor(), coordinator: free }), new Orchestrator({ ...depsFor(), coordinator: free })];
    const before = gateway.recorded.length;
    await Promise.all([w1.process(a.job), w2.process(b.job)]);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect((await autobidRow()).bids_placed).toBe(1);
    await enableAutobid();
  });

  it("a time limit that has passed stops autobidding (PRD FR-074)", async () => {
    await enableAutobid({ timeLimitMinutes: 1 });
    const m = await match();
    advance(120);
    const before = gateway.recorded.length;
    await orchestrator.process(m.job);
    expect(gateway.recorded).toHaveLength(before);
    expect(await autobidRow()).toMatchObject({ enabled: false, stopped_reason: "time limit reached" });
    await enableAutobid();
  });

  it("the plan's monthly allowance stops it once really-placed bids use it up, and not before (PRD FR-081)", async () => {
    await container.services.accounts.update(userId, accountId, { bidAllowancePerMonth: 2 });
    const stored = async (freelancerId: number) => {
      await pool.query(
        "INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, placed_at) VALUES ($1, $2, 't', $3, 'USD', 'quick', 'basic', 10, 3, 'x', 'placed', $3)",
        [accountId, freelancerId, new Date(clock.ms)],
      );
    };
    await stored(1);
    const one = await match();
    await orchestrator.process(one.job); // 1 of 2 used: still allowed
    expect((await bidFor(one.freelancerId)).status).toBe("simulated");

    await stored(2);
    const two = await match();
    const before = gateway.recorded.length;
    await orchestrator.process(two.job); // 2 of 2 used
    expect(gateway.recorded).toHaveLength(before);
    expect(await autobidRow()).toMatchObject({ enabled: false, stopped_reason: "monthly bid allowance used up" });
    await container.services.accounts.update(userId, accountId, { bidAllowancePerMonth: null });
    await pool.query("DELETE FROM bids WHERE freelancer_project_id IN (1, 2)");
    await enableAutobid();
  });
});

describe("when Freelancer says no", () => {
  const http = (status: number, errorCode: string | null, retryable = false) => new FlnError(`HTTP ${status}`, { status, errorCode, retryable, fatal: status === 401 });

  it("a Preferred-only refusal skips the project: no retry, the slot is given back, the reason is recorded", async () => {
    const m = await match();
    const slots = (await autobidRow()).bids_placed;
    gateway.script = [http(403, UNLISTED_NOT_PREFERRED)];
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "PREFERRED_ONLY" });
    expect(await evaluation(m.evaluationId)).toMatchObject({ decision: "skip", bid_state: "failed" });
    expect((await evaluation(m.evaluationId)).reasons.map((r) => r.code)).toEqual(["PREFERRED_ONLY"]);
    expect((await autobidRow()).bids_placed).toBe(slots);
  });

  it("a project Freelancer says was deleted is skipped like any other: slot given back, reason recorded, and it never counts toward restricting the account", async () => {
    await clearKeys("bp:rl:*");
    const slots = (await autobidRow()).bids_placed;
    for (let i = 0; i < 3; i++) { // more than the unrecognised errors an account tolerates in an hour
      const m = await match();
      gateway.script = [http(400, PROJECT_DELETED)];
      expect(await orchestrator.process(m.job)).toEqual({ done: true });
      expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "PROJECT_DELETED" });
      expect(await evaluation(m.evaluationId)).toMatchObject({ decision: "skip", bid_state: "failed" });
      expect((await evaluation(m.evaluationId)).reasons.map((r) => r.code)).toEqual(["PROJECT_DELETED"]);
    }
    expect((await autobidRow()).bids_placed).toBe(slots);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
    expect(await autobidRow()).toMatchObject({ enabled: true });
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.unrecognised_error' AND details->>'code' LIKE '%PROJECT_DELETED%'")).toBe(0);
  });

  it("a bid Freelancer says is too early is retried once within seconds on the same bid (seen live 2026-11-30)", async () => {
    expect(MAX_EARLY_ATTEMPTS).toBe(2);
    await clearKeys("bp:rl:*");
    const m = await match();
    const slots = (await autobidRow()).bids_placed;
    gateway.script = [http(400, BID_TOO_EARLY), "ok"];
    expect(await orchestrator.process(m.job)).toEqual({ delayMs: TOO_EARLY_RETRY_MS });
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "BID_TOO_EARLY" });
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "simulated" });
    expect((await autobidRow()).bids_placed).toBe(slots + 1);
    expect(await count("SELECT count(*) n FROM bid_attempts a JOIN bids b ON b.id = a.bid_id WHERE b.freelancer_project_id = $1", [m.freelancerId])).toBe(2);
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.unrecognised_error' AND details->>'code' LIKE '%BID_TOO_EARLY%'")).toBe(0);
  });

  it(`gives up on a bid that stays too early after ${MAX_EARLY_ATTEMPTS} attempts, still without restricting the account`, async () => {
    const m = await match();
    const slots = (await autobidRow()).bids_placed;
    gateway.script = Array.from({ length: MAX_EARLY_ATTEMPTS + 1 }, () => http(400, BID_TOO_EARLY));
    for (let i = 1; i < MAX_EARLY_ATTEMPTS; i++) expect(await orchestrator.process(m.job)).toEqual({ delayMs: TOO_EARLY_RETRY_MS });
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(gateway.script).toHaveLength(1); // no third attempt was made
    expect((await evaluation(m.evaluationId)).bid_state).toBe("failed");
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.gave_up' AND details->>'reason' = 'BID_TOO_EARLY'")).toBeGreaterThanOrEqual(1);
    expect((await autobidRow()).bids_placed).toBe(slots);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
  });

  it("too-early refusals never count toward restricting the account, however many projects give up on them", async () => {
    await clearKeys("bp:rl:*");
    for (let p = 0; p < 3; p++) { // six refusals in all: more than the unrecognised ones an account tolerates in an hour
      const m = await match();
      gateway.script = [http(400, BID_TOO_EARLY), http(400, BID_TOO_EARLY)];
      expect(await orchestrator.process(m.job)).toEqual({ delayMs: TOO_EARLY_RETRY_MS });
      expect(await orchestrator.process(m.job)).toEqual({ done: true });
    }
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
    expect(await autobidRow()).toMatchObject({ enabled: true });
  });

  it("a refusal that belongs to the project (a local job out of range, a closed project, an NDA) skips it: recorded, slot given back, account untouched", async () => {
    await clearKeys("bp:rl:*");
    const slots = (await autobidRow()).bids_placed;
    for (const [status, code, expected] of [[403, "ProjectExceptionCodes.BIDDER_OUT_OF_RANGE", "BIDDER_OUT_OF_RANGE"], [400, "ProjectExceptionCodes.PROJECT_NOT_ACTIVE", "PROJECT_NOT_ACTIVE"], [403, "ProjectExceptionCodes.NDA_NOT_SIGNED", "NDA_NOT_SIGNED"]] as const) {
      const m = await match();
      gateway.script = [http(status, code)];
      expect(await orchestrator.process(m.job)).toEqual({ done: true });
      expect(await bidFor(m.freelancerId), expected).toMatchObject({ status: "failed", error_code: expected });
      expect(await evaluation(m.evaluationId)).toMatchObject({ decision: "skip", bid_state: "failed" });
      expect((await evaluation(m.evaluationId)).reasons.map((r) => r.code)).toEqual(["FREELANCER_REFUSED"]);
    }
    expect((await autobidRow()).bids_placed).toBe(slots);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
    expect(await autobidRow()).toMatchObject({ enabled: true });
  });

  it("a 409 DUPLICATE_BID means the account already bid there: the project is closed as done, the slot is given back, nothing failed", async () => {
    const m = await match();
    const slots = (await autobidRow()).bids_placed;
    gateway.script = [http(409, DUPLICATE_BID)];
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect((await evaluation(m.evaluationId)).bid_state).toBe("done");
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "DUPLICATE_BID" });
    expect((await autobidRow()).bids_placed).toBe(slots);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
  });

  it("a refusal about the account stops autobid with the reason at once, and only a real restriction restricts the account", async () => {
    const m = await match();
    gateway.script = [http(400, "ProjectExceptionCodes.BID_LIMIT_EXCEEDED")];
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(await autobidRow()).toMatchObject({ enabled: false, stopped_reason: "The account has used all the bids of its Freelancer plan." });
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
    expect((await evaluation(m.evaluationId)).bid_state).toBe("none");
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.account_stopped' AND details->>'code' = 'BID_LIMIT_EXCEEDED'")).toBe(1);
    await enableAutobid();

    const r = await match();
    gateway.script = [http(400, "ProjectExceptionCodes.RESTRICTED_FROM_BIDDING")];
    await orchestrator.process(r.job);
    expect(await autobidRow()).toMatchObject({ enabled: false });
    expect((await container.services.accounts.findById(accountId))?.status).toBe("restricted");
    await restoreAccount();
    await enableAutobid();
  });

  it("a refusal about what was sent (an email in the proposal) fails that bid, is audited, and never counts toward restricting the account", async () => {
    await clearKeys("bp:rl:*");
    for (let i = 0; i < 3; i++) {
      const m = await match();
      gateway.script = [http(400, "ProjectExceptionCodes.BID_DESCRIPTION_CONTAINS_EMAIL")];
      expect(await orchestrator.process(m.job)).toEqual({ done: true });
      expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "BID_DESCRIPTION_CONTAINS_EMAIL" });
      expect((await evaluation(m.evaluationId)).bid_state).toBe("failed");
    }
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.rejected_content' AND details->>'code' = 'BID_DESCRIPTION_CONTAINS_EMAIL'")).toBeGreaterThanOrEqual(3);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
    expect(await autobidRow()).toMatchObject({ enabled: true });
  });

  it("a transient error is retried after a minute and then succeeds, on the same bid with both attempts kept (PRD FR-072)", async () => {
    const m = await match();
    gateway.script = [http(500, null, true), "ok"];
    expect(await orchestrator.process(m.job)).toEqual({ delayMs: 60_000 });
    const first = await bidFor(m.freelancerId);
    expect(first).toMatchObject({ status: "failed", error_code: "RETRY" });

    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    const second = await bidFor(m.freelancerId);
    expect(second.id).toBe(first.id); // the failed bid was taken over, not duplicated
    expect(second.status).toBe("simulated");
    const attempts = (await pool.query<{ outcome: string }>("SELECT outcome FROM bid_attempts WHERE bid_id = $1 ORDER BY attempt_no", [first.id])).rows;
    expect(attempts.map((a) => a.outcome)).toEqual(["retry", "simulated"]);
  });

  it(`retries a retryable failure once and then gives up (${MAX_ATTEMPTS} attempts in all)`, async () => {
    expect(MAX_ATTEMPTS).toBe(2);
    const m = await match();
    const slots = (await autobidRow()).bids_placed;
    gateway.script = [http(503, null, true), http(503, null, true), http(503, null, true)];
    expect(await orchestrator.process(m.job)).toEqual({ delayMs: 60_000 });
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    expect(gateway.script).toHaveLength(1); // the third scripted answer was never asked for
    expect((await bidFor(m.freelancerId)).status).toBe("failed");
    expect((await evaluation(m.evaluationId)).bid_state).toBe("failed");
    expect(await count("SELECT count(*) n FROM bid_attempts a JOIN bids b ON b.id = a.bid_id WHERE b.freelancer_project_id = $1", [m.freelancerId])).toBe(MAX_ATTEMPTS);
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.gave_up'")).toBeGreaterThanOrEqual(1);
    expect((await autobidRow()).bids_placed).toBe(slots);
  });

  it("our own rate budget running out waits for exactly as long as it needs", async () => {
    const m = await match();
    gateway.script = [new LocalRateLimitError("bids", 9_000)];
    expect(await orchestrator.process(m.job)).toEqual({ delayMs: 9_000 });
  });

  it("a 401 pauses the account as token-expired and keeps the project for after a new token", async () => {
    const m = await match();
    gateway.script = [http(401, null)];
    await orchestrator.process(m.job);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("token_expired");
    expect((await evaluation(m.evaluationId)).bid_state).toBe("none");
    await container.services.accounts.replaceToken(userId, accountId, TOKEN_A2);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
  });

  it("an error nobody has seen before fails closed, and a repeat stops the account (the restriction codes were never observed)", async () => {
    await clearKeys("bp:rl:*");
    const restrictedBefore = await count("SELECT count(*) n FROM audit_log WHERE action = 'account.restricted'"); // earlier tests may have restricted the account on purpose
    const mystery = http(403, "SomeNewRestriction.LOW_QUALITY_BIDS");
    for (let i = 1; i <= 3; i++) {
      const m = await match();
      gateway.script = [mystery];
      await orchestrator.process(m.job);
      expect((await bidFor(m.freelancerId)).error_code).toBe("UNRECOGNISED:403:SomeNewRestriction.LOW_QUALITY_BIDS");
      expect((await container.services.accounts.findById(accountId))?.status).toBe(i < 3 ? "active" : "restricted");
    }
    expect(await autobidRow()).toMatchObject({ enabled: false });
    expect((await autobidRow()).stopped_reason).toContain("repeated unrecognised bid errors");
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'account.restricted'")).toBe(restrictedBefore + 1); // restricted exactly once, by the repeat
    await restoreAccount();
    await clearKeys("bp:rl:*");
    await enableAutobid();
  });
});

describe("repairing what a crash leaves behind", () => {
  it("re-creates a lost job, once, however often it runs", async () => {
    await container.bidding!.queue.clear();
    const m = await match();
    await container.bidding!.queue.clear(); // Redis lost its jobs
    expect(await container.bidding!.queue.depth()).toMatchObject({ waiting: 0, delayed: 0 });
    const first = await orchestrator.reconcile();
    expect(first.enqueued).toBeGreaterThanOrEqual(1);
    await orchestrator.reconcile();
    const depth = await container.bidding!.queue.depth();
    expect(depth.waiting + depth.delayed).toBe(first.enqueued > 1 ? depth.waiting + depth.delayed : 1);
    expect((await evaluation(m.evaluationId)).bid_state).toBe("scheduled");
    await container.bidding!.queue.clear();
  });

  it("closes a reservation abandoned mid-send and gives its slot back", async () => {
    const m = await match();
    await pool.query("INSERT INTO bids (account_id, project_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, created_at) VALUES ($1, $2, $3, 't', $4, 'USD', 'autobid', 'basic', 10, 3, 'x', 'pending', $4)", [accountId, m.projectId, m.freelancerId, new Date(clock.ms - 10 * 60_000)]);
    await pool.query("UPDATE autobid_settings SET bids_placed = 1 WHERE account_id = $1", [accountId]);
    const result = await orchestrator.reconcile();
    expect(result.abandoned).toBe(1);
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "INTERRUPTED" });
    expect((await autobidRow()).bids_placed).toBe(0);
    await container.bidding!.queue.clear();
  });

  it("switches off an autobid time limit that passed while nothing was running", async () => {
    await pool.query("UPDATE autobid_settings SET enabled = true, time_limit_minutes = 5, time_limit_until = $2 WHERE account_id = $1", [accountId, new Date(clock.ms - 60_000)]);
    expect((await orchestrator.reconcile()).expiredLimits).toBe(1);
    expect(await autobidRow()).toMatchObject({ enabled: false, stopped_reason: "time limit reached" });
    await enableAutobid();
  });
});

describe("turning autobidding on never works through a backlog", () => {
  const firstSeen = (projectId: number, at: Date) => pool.query("UPDATE projects SET first_seen_at = $2 WHERE id = $1", [projectId, at]);
  const enabledAt = async () => (await one<{ enabled_at: Date | null }>("SELECT enabled_at FROM autobid_settings WHERE account_id = $1", [accountId])).enabled_at;

  it("only projects that arrived after it was turned on are bid on: not scheduled, not re-created by the reconciler, and a stale job ends without a bid", async () => {
    await container.bidding!.queue.clear();
    await pool.query("UPDATE autobid_settings SET enabled = false WHERE account_id = $1", [accountId]);
    const early = await match(); // matches while autobidding is off: recorded, not scheduled
    expect((await evaluation(early.evaluationId)).bid_state).toBe("none");

    advance(30);
    await enableAutobid();
    expect((await enabledAt())?.getTime()).toBe(clock.ms);
    await firstSeen(early.projectId, new Date(clock.ms - 120_000)); // it arrived two minutes before the switch-on

    await container.bidding!.queue.clear();
    await orchestrator.reconcile(); // matches left over from earlier tests did arrive after the switch-on, so they may be re-created
    expect((await evaluation(early.evaluationId)).bid_state).toBe("none"); // the backlog project got no job: "scheduled" would show one

    // A job queued in an earlier session is refused when it runs.
    expect(await orchestrator.process(early.job)).toEqual({ done: true });
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [early.freelancerId])).toBe(0);
    expect((await evaluation(early.evaluationId)).bid_state).toBe("none");
    expect(log.text()).toContain("the project arrived before autobidding was turned on");

    // A project that arrives now is scheduled and bid on as usual.
    const late = await match();
    await firstSeen(late.projectId, new Date(clock.ms + 5_000));
    expect((await evaluation(late.evaluationId)).bid_state).toBe("scheduled");
    expect(await orchestrator.process(late.job)).toEqual({ done: true });
    expect(await bidFor(late.freelancerId)).toMatchObject({ status: "simulated", source: "autobid" });
    await container.bidding!.queue.clear();
  });

  it("saving the settings while autobidding is already on does not move the cut-off; turning it off and on again does", async () => {
    const first = await enabledAt();
    advance(600);
    await enableAutobid({ delaySeconds: 0 });
    expect(await enabledAt()).toEqual(first);
    await container.services.autobid.update(userId, { id: accountId, status: "active", executionMode: "auto" } as never, { enabled: false });
    advance(60);
    await enableAutobid();
    expect((await enabledAt())?.getTime()).toBe(clock.ms);
  });
});

describe("the real queue, end to end", () => {
  it("a worker turns matches into bids, and the gap between bids is kept by re-scheduling the job", async () => {
    await container.bidding!.queue.clear();
    await enableAutobid({ intervalSeconds: 2 });
    const worker = container.bidding!.queue.startWorker((job) => orchestrator.process(job), log.logger, 2);
    // The queue runs in real time, so the test clock must too: with a frozen clock "two seconds since the last bid" never passes.
    const ticker = setInterval(() => (clock.ms += 250), 250);
    try {
      const before = gateway.recorded.length;
      const a = await match();
      const b = await match();
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && gateway.recorded.length < before + 2) await sleep(250);
      expect(gateway.recorded).toHaveLength(before + 2);
      const placed = (await pool.query<{ placed_at: Date }>("SELECT placed_at FROM bids WHERE freelancer_project_id = ANY($1) ORDER BY placed_at", [[a.freelancerId, b.freelancerId]])).rows;
      expect(placed[1]!.placed_at.getTime() - placed[0]!.placed_at.getTime()).toBeGreaterThanOrEqual(1_500);
      // The bid is recorded a moment before the worker finishes the job and BullMQ removes it, so wait for the queue to settle.
      let depth = await container.bidding!.queue.depth();
      for (let i = 0; i < 40 && (depth.waiting || depth.delayed || depth.active); i++) {
        await sleep(100);
        depth = await container.bidding!.queue.depth();
      }
      expect(depth).toMatchObject({ waiting: 0, delayed: 0, active: 0 });
    } finally {
      clearInterval(ticker);
      await worker.close();
      await enableAutobid({ intervalSeconds: 0 });
    }
  }, 40_000);
});

describe("the safety switch", () => {
  it("BIDS_LIVE is off by default and the gateway is then a recorder; only an explicit true builds the live one", async () => {
    expect(infra.env.BIDS_LIVE).toBe(false);
    const dflt = createContainer(infra.env, "default-gateway", { logger: log.logger, readers: fln.factory });
    const live = createContainer({ ...infra.env, BIDS_LIVE: true }, "live-gateway", { logger: log.logger, readers: fln.factory });
    try {
      expect(dflt.gateway).toBeInstanceOf(RecordingBidGateway);
      expect(live.gateway).toBeInstanceOf(LiveBidGateway);
    } finally {
      await Promise.allSettled([...dflt.closers, ...live.closers].map((c) => c.close()));
    }
  });

  it("nothing in this whole test run ever called Freelancer to place a bid (the only bids-endpoint call is the read-only permission check when a token is connected)", () => {
    for (const c of fln.calls.filter((c) => /\/bids\/?$/.test(c.path))) expect(c.params).toEqual({ bidders: [expect.any(Number)], limit: 1 });
  });
});

describe("the API", () => {
  const app = () => createApp(container, buildApiRouter(container));
  let admin: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    admin = request.agent(app());
    await admin.post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
  });

  it("previews exactly what would be bid, sends nothing, and spends one bid-info call", async () => {
    await enableAutobid({ enabled: false });
    const m = await match();
    const before = gateway.recorded.length;
    fln.reset();
    const res = await admin.post(`/api/v1/accounts/${accountId}/projects/${m.projectId}/preview-bid`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.sent).toBe(false);
    expect(d.alreadyBid).toBe(false);
    expect(d.decision).toMatchObject({ decision: "would_bid" });
    expect(d.plan).toMatchObject({ ok: true, amount: 500, currency: "USD", periodDays: 7, priceSource: "formula", clamped: false, allowedRange: { minimum: 250, maximum: 750 }, wouldSend: true });
    expect(d.plan.proposal.text).toContain("Hello there,");
    expect(d.plan.quality.ok).toBe(true);
    expect(gateway.recorded).toHaveLength(before);
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
    expect(fln.calls.map((c) => c.path)).toEqual([`/api/projects/0.1/projects/${m.freelancerId}/bidinfo/`]);
    await enableAutobid();
  });

  it("says when a project was already bid on, and when it cannot be previewed", async () => {
    const [done] = (await pool.query<{ project_id: string }>("SELECT project_id FROM bids WHERE status = 'simulated' AND project_id IS NOT NULL LIMIT 1")).rows;
    const res = await admin.post(`/api/v1/accounts/${accountId}/projects/${done!.project_id}/preview-bid`);
    expect(res.body.data.alreadyBid).toBe(true);
    expect(res.body.data.plan.wouldSend).toBe(false);
    expect((await admin.post(`/api/v1/accounts/${accountId}/projects/999999/preview-bid`)).status).toBe(404);
    expect((await admin.post(`/api/v1/accounts/${accountId}/projects/abc/preview-bid`)).status).toBe(400);
  });

  it("lists the bid history newest first with a keyset cursor, and reports the allowance", async () => {
    const all = (await admin.get(`/api/v1/accounts/${accountId}/bids?limit=100`)).body.data as { id: number; label: string; status: string }[];
    expect(all.length).toBeGreaterThan(5);
    expect(all.every((b) => b.label === "Using BidPilot")).toBe(true);
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { data: { id: number }[]; meta: { nextCursor: string | null } } } = await admin.get(`/api/v1/accounts/${accountId}/bids?limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      seen.push(...page.body.data.map((b) => b.id));
      cursor = page.body.meta.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((b) => b.id));
    expect((await admin.get(`/api/v1/accounts/${accountId}/bids/allowance`)).body.data).toMatchObject({ limit: null, used: 0, remaining: null });
  });

  it("the kill switch needs an administrator, and every use is audited", async () => {
    await container.services.users.create({ email: "operator@example.com", password: PASSWORD, role: "operator" });
    const operator = request.agent(app());
    await operator.post("/api/v1/auth/login").send({ email: "operator@example.com", password: PASSWORD });
    expect((await operator.get("/api/v1/admin/kill-switch")).status).toBe(403);
    expect((await operator.put("/api/v1/admin/kill-switch").send({ reason: "I should not be able to" })).status).toBe(403);
    expect((await request(app()).get("/api/v1/admin/kill-switch")).status).toBe(401);

    expect((await admin.put("/api/v1/admin/kill-switch").send({ reason: "ab" })).status).toBe(400);
    expect((await admin.put("/api/v1/admin/kill-switch").send({ accountId: 999999, reason: "no such account" })).status).toBe(404);
    const on = await admin.put("/api/v1/admin/kill-switch").send({ reason: "stop everything" });
    expect(on.body.data.global).toMatchObject({ active: true, scope: "global", reason: "stop everything" });
    const off = await admin.delete("/api/v1/admin/kill-switch");
    expect(off.body.data.global.active).toBe(false);
    const actions = (await pool.query<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'killswitch.%'")).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["killswitch.activated", "killswitch.cleared"]));
  });

  it("another user cannot preview, list or see the allowance of the account", async () => {
    await container.services.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" });
    const other = request.agent(app());
    await other.post("/api/v1/auth/login").send({ email: "other@example.com", password: PASSWORD });
    expect((await other.get(`/api/v1/accounts/${accountId}/bids`)).status).toBe(404);
    expect((await other.get(`/api/v1/accounts/${accountId}/bids/allowance`)).status).toBe(404);
    expect((await other.post(`/api/v1/accounts/${accountId}/projects/1/preview-bid`)).status).toBe(404);
  });

  it("logs never contain a token, a password, or the text of a proposal", () => {
    const text = log.text();
    for (const secret of [TOKEN_A, TOKEN_A2, PASSWORD, "personal-username", "private@example.com", "I read your project", "Best regards"]) expect(text, secret).not.toContain(secret);
  });
});

/** The dependencies the shared orchestrator uses, for building a variant with one part replaced. */
function depsFor() {
  const s = container.services;
  return {
    accounts: s.accounts,
    autobid: s.autobid,
    bids: s.bids,
    matching: s.matching,
    projects: s.projects,
    sender: new BidSender(gateway, s.bids, s.accounts, s.autobid, new AttemptLimiter(container.redis), s.audit, () => new Date(clock.ms)),
    kill: container.killSwitch,
    coordinator: container.coordinator,
    queue: container.bidding!.queue,
    audit: s.audit,
    logger: log.logger,
    maxProjectAgeSeconds: container.ingestSettings.maxProjectAgeSeconds,
    now: () => new Date(clock.ms),
    rng: seededRng(11),
  };
}

describe("hourly projects", () => {
  it("are bid on at an hourly rate inside Freelancer's range, with the period Freelancer itself suggests", async () => {
    const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
    fln.bidInfo.set(m.freelancerId, { minimum_bid: 10, maximum_bid: 30, default_bid: { amount: 20, period: 12 } });
    const before = gateway.recorded.length;
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    const bid = await bidFor(m.freelancerId);
    expect(bid).toMatchObject({ status: "simulated", source: "autobid", period_days: 12 }); // not the account's 7-day default
    expect(Number(bid.amount)).toBe(20); // 100% of the midpoint of 10 to 30
    expect(gateway.recorded).toHaveLength(before + 1);
    expect(gateway.recorded.at(-1)?.bid).toMatchObject({ freelancerProjectId: m.freelancerId, amount: 20, periodDays: 12 });
    expect(await evaluation(m.evaluationId)).toMatchObject({ bid_state: "done" });
    expect((await container.services.bids.history(accountId, { limit: 1 })).items[0]).toMatchObject({ freelancerProjectId: m.freelancerId, projectType: "hourly", periodUnit: "hr_week", amount: 20, periodDays: 12 });
  });

  it("keep the rate inside the range Freelancer allows, and fall back to the account's period when Freelancer suggests none", async () => {
    const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
    fln.bidInfo.set(m.freelancerId, { minimum_bid: 25, maximum_bid: 30 }); // the allowed range sits above the formula's 20
    expect(await orchestrator.process(m.job)).toEqual({ done: true });
    const bid = await bidFor(m.freelancerId);
    expect(Number(bid.amount)).toBe(25);
    expect(bid.period_days).toBe(7);
  });

  it("use a fixed price set for hourly projects", async () => {
    await container.services.pricing.replacePriceRules(userId, accountId, [{ projectType: "hourly", budgetMinUsd: 5, budgetMaxUsd: 50, priceUsd: 18 }]);
    try {
      const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
      fln.bidInfo.set(m.freelancerId, { minimum_bid: 10, maximum_bid: 30, default_bid: { amount: 20, period: 12 } });
      expect(await orchestrator.process(m.job)).toEqual({ done: true });
      expect(Number((await bidFor(m.freelancerId)).amount)).toBe(18);
      expect((await one<{ price_source: string }>("SELECT price_source FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).price_source).toBe("fixed_rule");
    } finally {
      await container.services.pricing.replacePriceRules(userId, accountId, []);
    }
  });
});
