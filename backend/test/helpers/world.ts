import pg from "pg";
import request from "supertest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import type { Env } from "../../src/config/env.js";
import { createContainer, type Container, type ContainerOverrides } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { seededRng } from "../../src/shared/domain/random.js";
import { captureLogger } from "./captureLogger.js";
import { startInfra, type TestInfra } from "./containers.js";
import { FakeFreelancer } from "./fakeFreelancer.js";
import { rawDetails, rawProject, type RawDetailsOptions, type RawProjectOptions } from "./rawApi.js";

export const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
export const PASSWORD = "correct horse battery staple";
export const ADMIN_EMAIL = "admin@example.com";

export interface World {
  infra: TestInfra;
  container: Container;
  pool: pg.Pool;
  userId: number;
  accountId: number;
  api: ReturnType<typeof request.agent>;
  fln: FakeFreelancer;
  clock: { ms: number };
  /** Puts a project on the fake Freelancer, polls once, and returns the stored project's ids. */
  match(opts?: { project?: Partial<RawProjectOptions>; details?: RawDetailsOptions }): Promise<{ freelancerId: number; projectId: number }>;
  /** A client with no session, for tests that must show a route refuses anonymous callers. */
  anonymous(): ReturnType<typeof request.agent>;
  /** A second user with their own account, for tests that must show one person never sees another's data. Created once, then reused. */
  addSecondUser(): Promise<{ userId: number; accountId: number; agent: ReturnType<typeof request.agent> }>;
  stop(): Promise<void>;
}

/**
 * A real database and Redis, the fake Freelancer, one admin and one account with templates and pricing at 100 percent
 * (so a 250 to 750 project is priced at exactly 500). The clock is fixed and moves only when a project is matched.
 */
export async function startWorld(overrides: ContainerOverrides = {}, idStart = 50_000_000, env: Partial<Env> = {}): Promise<World> {
  const infra = await startInfra();
  const log = captureLogger("debug");
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  const fln = new FakeFreelancer();
  fln.addToken(TOKEN_A, { id: 1001, jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] });
  const clock = { ms: Date.parse("2026-11-24T12:00:00.000Z") };
  const container = createContainer({ ...infra.env, BID_MAX_SIMILARITY: 1, ...env }, "test", { logger: log.logger, readers: fln.factory, now: () => new Date(clock.ms), rng: seededRng(5), ...overrides });
  const pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 3 });

  const s = container.services;
  const userId = (await s.users.create({ email: ADMIN_EMAIL, password: PASSWORD, role: "admin" })).id;
  const accountId = (await s.accounts.connect(userId, { token: TOKEN_A, label: "A" })).id;
  const categories = await s.templates.createDefaultCategories(accountId);
  await s.templates.createTemplate(accountId, { categoryId: categories[0]!.id, skillIds: [3, 9], content: "Hello {{owner_first_name}}, I read your project {{project_title}} with care and I would like to help you with it." });
  await s.templates.createTemplate(accountId, { categoryId: categories[1]!.id, skillIds: [3, 9], content: "I have built many solutions using {{matching_job_skills}} and I can start work right away if you are ready." });
  await s.templates.createTemplate(accountId, { categoryId: categories[4]!.id, skillIds: [3, 9], content: "Let us discuss the details so I can confirm the price and the schedule. Best regards." });
  await s.pricing.updateSettings(userId, accountId, { lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });

  const app = createApp(container, buildApiRouter(container));
  const api = request.agent(app);
  await api.post("/api/v1/auth/login").send({ email: ADMIN_EMAIL, password: PASSWORD });

  let nextId = idStart;
  let second: Promise<{ userId: number; accountId: number; agent: ReturnType<typeof request.agent> }> | undefined;
  const secondsAgo = (sec: number) => Math.floor((clock.ms - sec * 1000) / 1000);
  return {
    infra,
    container,
    pool,
    userId,
    accountId,
    api,
    fln,
    clock,
    anonymous: () => request.agent(app),
    async match(opts = {}) {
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
    },
    addSecondUser() {
      second ??= (async () => {
        const other = (await s.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" })).id;
        fln.addToken("TOKEN-B-SECRET-1c2d3e4f5a6b7c8d", { id: 2002, jobs: [{ id: 3, name: "PHP" }] });
        const account = (await s.accounts.connect(other, { token: "TOKEN-B-SECRET-1c2d3e4f5a6b7c8d", label: "B" })).id;
        const agent = request.agent(app);
        await agent.post("/api/v1/auth/login").send({ email: "other@example.com", password: PASSWORD });
        return { userId: other, accountId: account, agent };
      })();
      return second;
    },
    async stop() {
      await pool.end();
      await Promise.allSettled(container.closers.map((c) => c.close()));
      await infra.stop();
    },
  };
}
