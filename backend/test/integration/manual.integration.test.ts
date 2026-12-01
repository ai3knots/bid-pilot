import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { RecordingBidGateway, type BidOutcome, type BidRequest } from "../../src/infra/freelancer/bidGateway.js";
import { BID_TOO_EARLY, DUPLICATE_BID, UNLISTED_NOT_PREFERRED } from "../../src/infra/freelancer/classify.js";
import { LocalRateLimitError } from "../../src/infra/freelancer/rateLimited.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { seededRng } from "../../src/shared/domain/random.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { FakeFreelancer } from "../helpers/fakeFreelancer.js";
import { rawDetails, rawProject, type RawDetailsOptions, type RawProjectOptions } from "../helpers/rawApi.js";

const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
const TOKEN_A2 = "TOKEN-A2-SECRET-9a8b7c6d5e4f3a2b";
const PASSWORD = "correct horse battery staple";

class ScriptedGateway extends RecordingBidGateway {
  script: (Error | "ok")[] = [];
  override place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    const next = this.script.shift();
    return next instanceof Error ? Promise.reject(next) : super.place(accountId, bid);
  }
}

const clock = { ms: Date.parse("2026-11-24T12:00:00.000Z") };
const secondsAgo = (s: number) => Math.floor((clock.ms - s * 1000) / 1000);

let infra: TestInfra;
let container: Container;
let pool: pg.Pool;
let userId: number;
let accountId: number;
let api: ReturnType<typeof request.agent>;
let pythonTemplateId: number | undefined;
const fln = new FakeFreelancer();
const gateway = new ScriptedGateway();
const log = captureLogger("debug");

let nextId = 43_000_000;
interface Matched {
  freelancerId: number;
  projectId: number;
}

async function match(opts: { project?: Partial<RawProjectOptions>; details?: RawDetailsOptions } = {}): Promise<Matched> {
  const id = nextId++;
  fln.searchResults.unshift(rawProject({ id, time_submitted: secondsAgo(60), ...opts.project }));
  fln.details.set(id, rawDetails(id, opts.details ?? {}));
  const min = opts.project?.budget?.minimum ?? 250;
  const max = opts.project?.budget?.maximum ?? 750;
  fln.bidInfo.set(id, { minimum_bid: min, maximum_bid: max, default_bid: { amount: (min + max) / 2, period: 7 } });
  clock.ms += 15_000;
  await container.services.ingest.pollOnce();
  const row = (await pool.query<{ project_id: string }>("SELECT e.project_id FROM project_evaluations e JOIN projects p ON p.id = e.project_id WHERE p.freelancer_project_id = $1 AND e.account_id = $2", [id, accountId])).rows[0];
  if (!row) throw new Error("the project was not evaluated");
  return { freelancerId: id, projectId: Number(row.project_id) };
}

const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0] as T;
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: string }>(sql, params)).n);
const bidBasis = (freelancerId: number) => one<{ price_source: string | null; skill_id: string | null; skill_name: string | null; ai_fallback: string | null }>("SELECT price_source, skill_id, skill_name, ai_fallback FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [accountId, freelancerId]);
const bidFor = (freelancerId: number) => one<{ id: string; status: string; error_code: string | null; amount: string; period_days: number; description: string; source: string; kind: string }>("SELECT * FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [accountId, freelancerId]);
const autobidPlaced = async () => (await one<{ bids_placed: number }>("SELECT bids_placed FROM autobid_settings WHERE account_id = $1", [accountId]))?.bids_placed ?? 0;
const place = (projectId: number, body?: object, key?: string) => {
  const r = api.post(`/api/v1/accounts/${accountId}/projects/${projectId}/bids`);
  if (key) r.set("Idempotency-Key", key);
  return body === undefined ? r : r.send(body);
};
const preview = (projectId: number, body: object = {}) => api.post(`/api/v1/accounts/${accountId}/projects/${projectId}/preview-bid`).send(body);
const clearKeys = async (pattern: string) => {
  const keys = await container.redis.keys(pattern);
  if (keys.length) await container.redis.del(...keys);
};
const http = (status: number, errorCode: string | null, retryable = false) => new FlnError(`HTTP ${status}`, { status, errorCode, retryable, fatal: status === 401 });

beforeAll(async () => {
  infra = await startInfra();
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  fln.addToken(TOKEN_A, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  fln.addToken(TOKEN_A2, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  container = createContainer({ ...infra.env, BID_MAX_SIMILARITY: 1 }, "test", { logger: log.logger, readers: fln.factory, gateway, now: () => new Date(clock.ms), rng: seededRng(5) });
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 3 });

  const s = container.services;
  userId = (await s.users.create({ email: "admin@example.com", password: PASSWORD, role: "admin" })).id;
  accountId = (await s.accounts.connect(userId, { token: TOKEN_A, label: "A" })).id;
  const categories = await s.templates.createDefaultCategories(accountId);
  const [greeting, intro, closing] = [categories[0]!, categories[1]!, categories[4]!];
  // Two greetings, so repeated generation can give different drafts.
  await s.templates.createTemplate(accountId, { categoryId: greeting.id, skillIds: [3, 9], content: "Hello {{owner_first_name}}, I read your project {{project_title}} with care and I would like to help you with it." });
  await s.templates.createTemplate(accountId, { categoryId: greeting.id, skillIds: [3, 9], content: "Good day, {{project_title}} caught my eye straight away, and I think my background fits what you describe very well." });
  await s.templates.createTemplate(accountId, { categoryId: intro.id, skillIds: [3, 9], content: "I have built many solutions using {{matching_job_skills}} and I can start work right away if you are ready." });
  await s.templates.createTemplate(accountId, { categoryId: closing.id, skillIds: [3, 9], content: "Let us discuss the details so I can confirm the price and the schedule. Best regards." });
  await s.pricing.updateSettings(userId, accountId, { lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });

  api = request.agent(createApp(container, buildApiRouter(container)));
  await api.post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
}, 240_000);

afterAll(async () => {
  await pool.end();
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

beforeEach(() => {
  gateway.script = [];
});

describe("Place Bid (one click)", () => {
  it("builds the proposal and price, places the bid, and answers 201 with what was done", async () => {
    const m = await match({ project: { title: "Build an online store" } });
    const before = gateway.recorded.length;
    const res = await place(m.projectId);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ simulated: true, replayed: false });
    expect(res.body.data.bid).toMatchObject({ status: "simulated", source: "quick", label: "Using BidPilot", kind: "basic", amount: 500, currency: "USD", periodDays: 7, freelancerProjectId: m.freelancerId });

    const bid = await bidFor(m.freelancerId);
    expect(bid.description).toContain("Build an online store");
    expect(bid.description).not.toMatch(/\{\{|\}\}/); // every placeholder was filled (the owner's name has no source, so it uses the fallback)
    expect(gateway.recorded).toHaveLength(before + 1);
    expect(gateway.recorded.at(-1)?.bid).toMatchObject({ freelancerProjectId: m.freelancerId, bidderId: 1001, amount: 500, periodDays: 7 });
    expect((await one<{ outcome: string }>("SELECT outcome FROM bid_attempts WHERE bid_id = $1", [bid.id])).outcome).toBe("simulated");
    expect(await one<{ bid_state: string }>("SELECT e.bid_state FROM project_evaluations e WHERE e.project_id = $1", [m.projectId])).toMatchObject({ bid_state: "done" });
    expect(await count("SELECT count(*) n FROM audit_log WHERE action = 'bid.simulated' AND (details->>'manual')::boolean AND actor_user_id = $1", [userId])).toBe(1);
  });

  it("copies the project and client onto the bid, so history survives the project being purged", async () => {
    const m = await match({ project: { title: "Snapshot me" } });
    expect((await place(m.projectId)).status).toBe(201);
    const row = await one<{ project_type: string; project_skills: { id: number; name: string }[]; client_country: string; client_rating: string | null; sealed: boolean }>(
      "SELECT project_type, project_skills, client_country, client_rating, sealed FROM bids WHERE freelancer_project_id = $1",
      [m.freelancerId],
    );
    expect(row).toMatchObject({ project_type: "fixed", client_country: "US", sealed: false });
    expect(row.project_skills.map((x) => x.name)).toEqual(["PHP", "MySQL"]);
    // The copy is independent of the project row.
    await pool.query("DELETE FROM projects WHERE freelancer_project_id = $1", [m.freelancerId]);
    expect(await one<{ project_type: string }>("SELECT project_type FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toMatchObject({ project_type: "fixed" });
  });

  it("says so when the project already has a bid (PRD FR-140)", async () => {
    const m = await match();
    expect((await place(m.projectId)).status).toBe(201);
    const again = await place(m.projectId);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: "CONFLICT", message: "You have already bid on this project.", details: { code: "BID_EXISTS" } });
  });

  it("does not use up the autobid limit, and is not stopped by the kill switch, which governs automation (PRD FR-078)", async () => {
    await container.services.admin.activate(userId, {}, "stop the robots");
    const before = await autobidPlaced();
    const m = await match();
    expect((await place(m.projectId)).status).toBe(201);
    expect(await autobidPlaced()).toBe(before);
    await container.services.admin.clear(userId, {});
  });

  it("works for a project the account's rules would not auto-bid, such as one the filters skipped", async () => {
    await container.services.filters.replace(userId, accountId, "bid", { ...(await container.services.filters.get(accountId, "bid")), minFixedUsd: 100_000 });
    const m = await match(); // skipped by the budget floor, so no "would bid" decision
    expect((await one<{ decision: string }>("SELECT decision FROM project_evaluations WHERE project_id = $1", [m.projectId])).decision).toBe("skip");
    expect((await place(m.projectId)).status).toBe(201); // a person decides, the filters only guide
    await container.services.filters.replace(userId, accountId, "bid", { ...(await container.services.filters.get(accountId, "bid")), minFixedUsd: 30 });
  });
});

describe("a skill link (one click for a chosen skill)", () => {
  beforeAll(async () => {
    const portfolio = (await container.services.templates.listCategories(accountId))[3]!;
    pythonTemplateId = (await container.services.templates.createTemplate(accountId, { categoryId: portfolio.id, skillIds: [14], content: "I have also shipped Python tools for clients like yours, so I can help with scripts and with data work." })).id;
  });
  afterAll(async () => {
    if (pythonTemplateId) await container.services.templates.deleteTemplate(accountId, pythonTemplateId);
  });

  it("builds the proposal around the skill that was clicked", async () => {
    const jobs = [{ id: 3, name: "PHP" }, { id: 14, name: "Python" }];
    const python = await match({ project: { jobs } });
    const res = await place(python.projectId, { skillId: 14 });
    expect(res.status).toBe(201);
    expect((await bidFor(python.freelancerId)).description).toContain("Python tools");

    const php = await match({ project: { jobs } });
    expect((await place(php.projectId, { skillId: 3 })).status).toBe(201);
    expect((await bidFor(php.freelancerId)).description).not.toContain("Python tools");
  });

  it("refuses a skill the project does not have, or the account has switched off, with a clear reason", async () => {
    const m = await match({ project: { jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }] } });
    const res = await place(m.projectId, { skillId: 14 });
    expect(res.status).toBe(412);
    expect(res.body.error.details).toMatchObject({ code: "NO_MATCHING_SKILL" });
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
  });
});

describe("Customize", () => {
  it("sends exactly the text and price the person edited, and records it as a custom bid", async () => {
    const m = await match();
    const text = "Hello, I have read the brief twice. I can deliver this in a week and I will keep you updated every day.";
    const res = await place(m.projectId, { text, amount: 420, periodDays: 5 });
    expect(res.status).toBe(201);
    expect(res.body.data.bid).toMatchObject({ source: "custom_ui", label: "Using BidPilot", amount: 420, periodDays: 5 });
    expect((await bidFor(m.freelancerId)).description).toBe(text);
    expect(gateway.recorded.at(-1)?.bid).toMatchObject({ amount: 420, periodDays: 5, description: text });
    // The history says the person set the price, and that no skill was behind a text written by hand.
    expect(await bidBasis(m.freelancerId)).toMatchObject({ price_source: "manual", skill_name: null, ai_fallback: null });
  });

  it("records what set the price and which skill the proposal was written around", async () => {
    const generated = await match();
    expect((await place(generated.projectId)).status).toBe(201);
    const row = await bidBasis(generated.freelancerId);
    expect(row.price_source).toMatch(/^(skill_rule|category_rule|currency_rule|fixed_rule|formula)$/);
    expect(["PHP", "MySQL"]).toContain(row.skill_name);
    expect(row.skill_id).not.toBeNull();

    const worded = await match();
    expect((await place(worded.projectId, { text: "A short custom note about how I would approach this job." })).status).toBe(201);
    expect((await bidBasis(worded.freelancerId)).price_source).toBe(row.price_source); // the text is the person's, the price still comes from the rules
  });

  it("changing only the price keeps the generated proposal; changing only the text keeps the rules' price", async () => {
    const a = await match();
    const priced = await place(a.projectId, { amount: 300 });
    expect(priced.body.data.bid).toMatchObject({ amount: 300, source: "quick", periodDays: 7 });
    expect((await bidFor(a.freelancerId)).description).toContain("Best regards");

    const b = await match();
    const worded = await place(b.projectId, { text: "A short custom note about how I would approach this job." });
    expect(worded.body.data.bid).toMatchObject({ amount: 500, periodDays: 7, source: "custom_ui" });
  });

  it("refuses a price outside the range Freelancer allows, naming the range", async () => {
    const m = await match();
    for (const amount of [249, 751, 5_000]) {
      const res = await place(m.projectId, { amount });
      expect(res.status, String(amount)).toBe(400);
      expect(JSON.stringify(res.body.error.details)).toContain("between 250 and 750 USD");
    }
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
    expect((await place(m.projectId, { amount: 250 })).status).toBe(201); // the bounds themselves are allowed
  });

  it("rejects text with a leftover placeholder, an empty text and nonsense fields", async () => {
    const m = await match();
    const stray = await place(m.projectId, { text: "Hello {{owner_name}}, I would like to help with your project today." });
    expect(stray.status).toBe(400);
    expect(JSON.stringify(stray.body.error.details)).toContain("placeholder");
    for (const bad of [{ text: "   " }, { amount: -5 }, { amount: 0 }, { periodDays: 0 }, { periodDays: 400 }, { skillId: "PHP" }, { skillId: -1 }]) {
      expect((await place(m.projectId, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
  });

  it("works even when the account has no template for the project, because the person wrote the text", async () => {
    const m = await match({ project: { jobs: [{ id: 14, name: "Python" }] } }); // no template covers Python (the skill link test removed its own)
    const generated = await place(m.projectId);
    expect(generated.status).toBe(412);
    expect(generated.body.error.details).toMatchObject({ code: "NO_MATCHING_TEMPLATE" });
    const custom = await place(m.projectId, { text: "I write Python for a living and can start on this straight away." });
    expect(custom.status).toBe(201);
  });
});

describe("Generate Random Bid (repeatable, read-only)", () => {
  it("gives different drafts on repeat, for any skill, and never sends or stores anything", async () => {
    const m = await match();
    const before = { sent: gateway.recorded.length, bids: await count("SELECT count(*) n FROM bids") };
    const drafts = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const res = await api.post(`/api/v1/accounts/${accountId}/projects/${m.projectId}/preview-bid`).send({ skillId: 3 });
      expect(res.status).toBe(200);
      expect(res.body.data.sent).toBe(false);
      drafts.add(res.body.data.plan.proposal.text);
    }
    expect(drafts.size).toBeGreaterThan(1);
    expect(gateway.recorded).toHaveLength(before.sent);
    expect(await count("SELECT count(*) n FROM bids")).toBe(before.bids);
    const noBody = await api.post(`/api/v1/accounts/${accountId}/projects/${m.projectId}/preview-bid`);
    expect(noBody.status).toBe(200);
    const badSkill = await api.post(`/api/v1/accounts/${accountId}/projects/${m.projectId}/preview-bid`).send({ skillId: 999 });
    expect(badSkill.body.data.plan).toMatchObject({ ok: false, reason: "NO_MATCHING_SKILL" });
  });
});

describe("a double click, or two people, never means two bids", () => {
  it("a repeated Idempotency-Key returns the first result and sends once (PRD: Idempotency-Key)", async () => {
    const m = await match();
    const before = gateway.recorded.length;
    const first = await place(m.projectId, {}, "click-0001-abcdef");
    const second = await place(m.projectId, {}, "click-0001-abcdef");
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({ replayed: true });
    expect(second.body.data.bid.id).toBe(first.body.data.bid.id);
    expect(gateway.recorded).toHaveLength(before + 1);
  });

  it("two identical requests at once: one bid, the other is told to wait or gets the same answer", async () => {
    const m = await match();
    const before = gateway.recorded.length;
    const [a, b] = await Promise.all([place(m.projectId, {}, "click-0002-abcdef"), place(m.projectId, {}, "click-0002-abcdef")]);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect([a.status, b.status].sort()).toSatisfy((s: number[]) => s[0] === 200 || s[0] === 201 ? s.includes(201) : false);
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(1);
  });

  it("two different requests for one project at once: one bid, the other is refused", async () => {
    const m = await match();
    const before = gateway.recorded.length;
    const [a, b] = await Promise.all([place(m.projectId, {}, "click-0003-aaaaaa"), place(m.projectId, {}, "click-0003-bbbbbb")]);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it("a failed request frees its key, so the person can retry with it", async () => {
    const m = await match();
    gateway.script = [http(500, null, true)];
    expect((await place(m.projectId, {}, "click-0004-abcdef")).status).toBe(502);
    expect((await place(m.projectId, {}, "click-0004-abcdef")).status).toBe(201);
  });

  it("rejects a malformed key", async () => {
    const m = await match();
    for (const key of ["short", "has spaces in it", "x".repeat(200)]) expect((await place(m.projectId, {}, key)).status, key).toBe(400);
  });
});

describe("an hourly project", () => {
  it("can be bid on by hand: an hourly rate inside the range, the period Freelancer suggests, and the preview says so", async () => {
    const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
    fln.bidInfo.set(m.freelancerId, { minimum_bid: 10, maximum_bid: 30, default_bid: { amount: 20, period: 12 } });
    const shown = (await preview(m.projectId)).body.data.plan;
    expect(shown).toMatchObject({ ok: true, amount: 20, periodDays: 12, periodSource: "freelancer" });
    const before = gateway.recorded.length;
    const res = await place(m.projectId);
    expect(res.status).toBe(201);
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "simulated", source: "quick", period_days: 12 });
    expect(Number((await bidFor(m.freelancerId)).amount)).toBe(20);
    expect(gateway.recorded).toHaveLength(before + 1);
    expect(gateway.recorded.at(-1)?.bid).toMatchObject({ freelancerProjectId: m.freelancerId, amount: 20, periodDays: 12 });
  });

  it("is still refused when the rate typed by hand is outside what Freelancer allows", async () => {
    const m = await match({ project: { type: "hourly", budget: { minimum: 10, maximum: 30 } } });
    const res = await place(m.projectId, { amount: 500 });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await count("SELECT count(*) n FROM bids WHERE freelancer_project_id = $1", [m.freelancerId])).toBe(0);
  });
});

describe("what is refused before anything is sent", () => {
  it("an account whose plan allowance is used up (PRD FR-081)", async () => {
    await container.services.accounts.update(userId, accountId, { bidAllowancePerMonth: 1 });
    const filler = await match();
    await pool.query("INSERT INTO bids (account_id, freelancer_project_id, project_title, project_posted_at, currency_code, source, kind, amount, period_days, description, status, placed_at) VALUES ($1, $2, 't', $3, 'USD', 'quick', 'basic', 10, 3, 'x', 'placed', $3)", [accountId, 999_001, new Date(clock.ms)]);
    const res = await place(filler.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error.details).toMatchObject({ code: "ALLOWANCE_USED" });
    await container.services.accounts.update(userId, accountId, { bidAllowancePerMonth: null });
    await pool.query("DELETE FROM bids WHERE freelancer_project_id = 999001");
  });

  it("an account with an expired token, or one stopped after a restriction", async () => {
    const m = await match();
    await pool.query("UPDATE freelancer_accounts SET status = 'token_expired' WHERE id = $1", [accountId]);
    expect((await place(m.projectId)).body.error.details).toMatchObject({ code: "TOKEN_EXPIRED" });
    await pool.query("UPDATE freelancer_accounts SET status = 'restricted' WHERE id = $1", [accountId]);
    expect((await place(m.projectId)).body.error.details).toMatchObject({ code: "RESTRICTED" });
    await pool.query("UPDATE freelancer_accounts SET status = 'paused' WHERE id = $1", [accountId]);
    expect((await place(m.projectId)).status).toBe(201); // paused only stops automation: a person may still bid
    await pool.query("UPDATE freelancer_accounts SET status = 'active' WHERE id = $1", [accountId]);
  });

  it("an unknown project, a malformed id, someone else's account, and no login", async () => {
    expect((await place(999_999, {})).status).toBe(404);
    expect((await api.post(`/api/v1/accounts/${accountId}/projects/abc/bids`)).status).toBe(400);
    await container.services.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" });
    const other = request.agent(createApp(container, buildApiRouter(container)));
    await other.post("/api/v1/auth/login").send({ email: "other@example.com", password: PASSWORD });
    expect((await other.post(`/api/v1/accounts/${accountId}/projects/1/bids`).send({})).status).toBe(404);
    expect((await request(createApp(container, buildApiRouter(container))).post(`/api/v1/accounts/${accountId}/projects/1/bids`).send({})).status).toBe(401);
  });
});

describe("when Freelancer says no, the person is told what to do", () => {
  it("Preferred-only: a clear message, and the bid is kept as failed so nothing is lost", async () => {
    const m = await match();
    gateway.script = [http(403, UNLISTED_NOT_PREFERRED)];
    const res = await place(m.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error).toMatchObject({ message: "Only Preferred Freelancers can bid on this project.", details: { code: "PREFERRED_ONLY" } });
    expect(await bidFor(m.freelancerId)).toMatchObject({ status: "failed", error_code: "PREFERRED_ONLY" });
  });

  it("each documented refusal is explained in plain words with its own code, and none of them counts toward restricting the account", async () => {
    const cases = [
      [403, "ProjectExceptionCodes.BIDDER_OUT_OF_RANGE", "BIDDER_OUT_OF_RANGE", /local job/],
      [400, "ProjectExceptionCodes.PROJECT_NOT_ACTIVE", "PROJECT_NOT_ACTIVE", /closed or frozen/],
      [403, "ProjectExceptionCodes.NDA_NOT_SIGNED", "NDA_NOT_SIGNED", /NDA/],
      [400, "ProjectExceptionCodes.BID_DESCRIPTION_CONTAINS_EMAIL", "BID_DESCRIPTION_CONTAINS_EMAIL", /email address/],
      [409, DUPLICATE_BID, "DUPLICATE_BID", /already has a bid/],
      [400, BID_TOO_EARLY, "BID_TOO_EARLY", /too early/],
    ] as const;
    for (const [status, code, expected, words] of cases) {
      const m = await match();
      gateway.script = [http(status, code)];
      const res = await place(m.projectId);
      expect(res.status, expected).toBe(412);
      expect(res.body.error, expected).toMatchObject({ details: { code: expected } });
      expect(res.body.error.message, expected).toMatch(words);
      expect(await bidFor(m.freelancerId), expected).toMatchObject({ status: "failed", error_code: expected });
    }
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");
  });

  it("a refusal about the account tells the person, turns autobid off, and a real restriction restricts the account", async () => {
    const m = await match();
    gateway.script = [http(400, "ProjectExceptionCodes.BID_LIMIT_EXCEEDED")];
    const res = await place(m.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error).toMatchObject({ details: { code: "BID_LIMIT_EXCEEDED" } });
    expect(res.body.error.message).toMatch(/used all the bids/);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("active");

    const r = await match();
    gateway.script = [http(400, "ProjectExceptionCodes.RESTRICTED_FROM_BIDDING")];
    expect((await place(r.projectId)).status).toBe(412);
    expect((await container.services.accounts.findById(accountId))?.status).toBe("restricted");
    await pool.query("UPDATE freelancer_accounts SET status = 'active', paused_reason = NULL WHERE id = $1", [accountId]);
  });

  it("a transient error says nothing was sent; trying again takes over the same failed bid", async () => {
    const m = await match();
    gateway.script = [http(503, null, true)];
    const failed = await place(m.projectId);
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatchObject({ code: "UPSTREAM_ERROR", details: { code: "TRANSIENT", retryable: true } });
    expect(failed.body.error.message).toContain("Nothing was sent");
    const firstId = (await bidFor(m.freelancerId)).id;

    const ok = await place(m.projectId);
    expect(ok.status).toBe(201);
    expect((await bidFor(m.freelancerId)).id).toBe(firstId);
    expect(await count("SELECT count(*) n FROM bid_attempts WHERE bid_id = $1", [firstId])).toBe(2);
  });

  it("our own rate budget running out answers 429 with Retry-After", async () => {
    const m = await match();
    gateway.script = [new LocalRateLimitError("bids", 12_000)];
    const res = await place(m.projectId);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("RATE_LIMITED");
    expect(res.headers["retry-after"]).toBe("12");
  });

  it("a 401 pauses the account as token-expired and says so", async () => {
    const m = await match();
    gateway.script = [http(401, null)];
    const res = await place(m.projectId);
    expect(res.status).toBe(412);
    expect(res.body.error.details).toMatchObject({ code: "TOKEN_EXPIRED" });
    expect((await container.services.accounts.findById(accountId))?.status).toBe("token_expired");
    await container.services.accounts.replaceToken(userId, accountId, TOKEN_A2);
  });

  it("an unrecognised refusal is recorded and reported without internals, and a repeat stops the account", async () => {
    await clearKeys("bp:rl:*");
    for (let i = 1; i <= 3; i++) {
      const m = await match();
      gateway.script = [http(403, "SomeNewRestriction.LOW_QUALITY_BIDS")];
      const res = await place(m.projectId);
      expect(res.status).toBe(502);
      expect(res.body.error).toMatchObject({ code: "UPSTREAM_ERROR", details: { code: "REFUSED" } });
      expect((await bidFor(m.freelancerId)).error_code).toBe("UNRECOGNISED:403:SomeNewRestriction.LOW_QUALITY_BIDS");
      expect((await container.services.accounts.findById(accountId))?.status).toBe(i < 3 ? "active" : "restricted");
    }
    await pool.query("UPDATE freelancer_accounts SET status = 'active', paused_reason = NULL WHERE id = $1", [accountId]);
    await clearKeys("bp:rl:*");
  });
});

describe("the bid history and the log", () => {
  it("lists manual bids with their origin, newest first", async () => {
    const page = (await api.get(`/api/v1/accounts/${accountId}/bids?limit=100`)).body.data as { source: string; label: string; status: string }[];
    expect(page.length).toBeGreaterThan(10);
    expect(new Set(page.map((b) => b.source))).toEqual(new Set(["quick", "custom_ui"]));
    expect(page.every((b) => b.label === "Using BidPilot")).toBe(true);
  });

  it("nothing in the log is a token, a password or the text of a proposal", () => {
    const text = log.text();
    for (const secret of [TOKEN_A, TOKEN_A2, PASSWORD, "I read your project", "Best regards", "I have read the brief twice", "Python tools"]) expect(text, secret).not.toContain(secret);
  });

  it("no bid was ever really sent: the only request the fake Freelancer saw at the bids endpoint is the read-only permission check made when a token is connected", () => {
    for (const c of fln.calls.filter((c) => /\/bids\/?$/.test(c.path))) expect(c.params).toEqual({ bidders: [expect.any(Number)], limit: 1 });
  });
});
