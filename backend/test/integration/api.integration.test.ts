import type { Express } from "express";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApiRouter } from "../../src/api.js";
import { createApp } from "../../src/app.js";
import { createContainer, type Container } from "../../src/container.js";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";
import { FakeFreelancer } from "../helpers/fakeFreelancer.js";

const TOKEN_A = "TOKEN-A-SECRET-8f3a91c2d4e5b6a7";
const TOKEN_B = "TOKEN-B-SECRET-1c2d3e4f5a6b7c8d";
const TOKEN_A2 = "TOKEN-A2-SECRET-9a8b7c6d5e4f3a2b";
const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "another long passphrase 2026";

const SKILLS = [
  { id: 3, name: "PHP" },
  { id: 9, name: "MySQL" },
  { id: 14, name: "Python" },
];

let infra: TestInfra;
let container: Container;
let app: Express;
let pool: pg.Pool;
const fln = new FakeFreelancer();
const log = captureLogger("debug");

const agent = () => request.agent(app);
type Agent = ReturnType<typeof agent>;
const body = (res: { body: unknown }) => res.body as { data: any; meta: any; error: any };

async function login(email: string, password = PASSWORD): Promise<Agent> {
  const a = agent();
  const res = await a.post("/api/v1/auth/login").send({ email, password });
  expect(res.status, "login").toBe(200);
  return a;
}

let admin: Agent;
let accountId: number;

beforeAll(async () => {
  infra = await startInfra();
  await runMigrations(infra.env.DATABASE_URL, log.logger);
  fln.addToken(TOKEN_A, { id: 1001, jobs: SKILLS });
  fln.addToken(TOKEN_A2, { id: 1001, jobs: SKILLS });
  fln.addToken(TOKEN_B, { id: 2002, jobs: [{ id: 3, name: "PHP" }] });
  container = createContainer(infra.env, "test", { logger: log.logger, readers: fln.factory });
  app = createApp(container, buildApiRouter(container));
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 2 });
  await container.services.users.create({ email: "admin@example.com", password: PASSWORD, role: "admin" });
  await container.services.users.create({ email: "other@example.com", password: PASSWORD, role: "operator" });
}, 240_000);

afterAll(async () => {
  await pool.end();
  await Promise.allSettled(container.closers.map((c) => c.close()));
  await infra.stop();
});

describe("authentication", () => {
  it("rejects every protected route without a session", async () => {
    for (const path of ["/api/v1/accounts", "/api/v1/auth/me", "/api/v1/accounts/1/skills", "/api/v1/accounts/1/templates"]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(401);
      expect(body(res).error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const unknown = await request(app).post("/api/v1/auth/login").send({ email: "nobody@example.com", password: PASSWORD });
    const wrong = await request(app).post("/api/v1/auth/login").send({ email: "admin@example.com", password: "wrong password here" });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(body(unknown).error.message).toBe(body(wrong).error.message);
    expect(unknown.headers["set-cookie"]).toBeUndefined();
  });

  it("logs in with a hardened cookie, serves /me and logs out for good", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({ email: "Admin@Example.com", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(body(res).data.user).toEqual({ id: expect.any(Number), email: "admin@example.com", role: "admin", twoFactorEnabled: false, mustChangePassword: false });
    expect(JSON.stringify(res.body)).not.toMatch(/hash|argon/i);
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0] ?? "";
    expect(cookie).toMatch(/^bp_sid=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);

    const session = request.agent(app);
    await session.post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
    expect((await session.get("/api/v1/auth/me")).status).toBe(200);
    expect((await session.post("/api/v1/auth/logout")).status).toBe(200);
    expect((await session.get("/api/v1/auth/me")).status).toBe(401);
  });

  it("stores only a hash of the session id in Redis", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({ email: "admin@example.com", password: PASSWORD });
    const sid = /bp_sid=([^;]+)/.exec((res.headers["set-cookie"] as unknown as string[])[0] ?? "")?.[1] ?? "";
    expect(sid).toHaveLength(43);
    const keys = await container.redis.keys("bp:session:*");
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join(" ")).not.toContain(sid);
  });

  it("throttles repeated failures per email, and a success earlier does not unlock it", async () => {
    const email = "throttle@example.com";
    await container.services.users.create({ email, password: PASSWORD, role: "operator" });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await request(app).post("/api/v1/auth/login").send({ email, password: "bad password number " + i })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses.slice(5)).toEqual([429, 429]);
    const blocked = await request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("refuses state-changing requests from a foreign origin", async () => {
    const res = await request(app).post("/api/v1/auth/login").set("Origin", "https://evil.example").send({ email: "admin@example.com", password: PASSWORD });
    expect(res.status).toBe(403);
    const same = await request(app).post("/api/v1/auth/login").set("Origin", "http://127.0.0.1").set("Host", "127.0.0.1").send({ email: "admin@example.com", password: PASSWORD });
    expect(same.status).toBe(200);
  });

  it("changing the password signs out other sessions and keeps the current one", async () => {
    await container.services.users.create({ email: "changer@example.com", password: PASSWORD, role: "operator" });
    const a = await login("changer@example.com");
    const b = await login("changer@example.com");
    const weak = await a.post("/api/v1/auth/change-password").send({ oldPassword: PASSWORD, newPassword: "short" });
    expect(weak.status).toBe(400);
    expect(JSON.stringify(weak.body)).not.toContain("short");
    const wrongOld = await a.post("/api/v1/auth/change-password").send({ oldPassword: "not my password", newPassword: NEW_PASSWORD });
    expect(wrongOld.status).toBe(401);
    expect((await a.post("/api/v1/auth/change-password").send({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(200);
    expect((await a.get("/api/v1/auth/me")).status).toBe(200);
    expect((await b.get("/api/v1/auth/me")).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/login").send({ email: "changer@example.com", password: PASSWORD })).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/login").send({ email: "changer@example.com", password: NEW_PASSWORD })).status).toBe(200);
  });
});

describe("connecting an account and the token vault", () => {
  it("rejects a token that Freelancer refuses, without echoing it", async () => {
    admin = await login("admin@example.com");
    const res = await admin.post("/api/v1/accounts").send({ token: "BAD-TOKEN-NOT-KNOWN-TO-FREELANCER" });
    expect(res.status).toBe(400);
    expect(body(res).error.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(res.body)).not.toContain("BAD-TOKEN");
  });

  it("connects an account: verifies the token, stores it encrypted, syncs skills", async () => {
    const res = await admin.post("/api/v1/accounts").send({ token: TOKEN_A, label: "Main account" });
    expect(res.status).toBe(201);
    const account = body(res).data;
    accountId = account.id;
    expect(account).toMatchObject({ label: "Main account", freelancerUserId: 1001, status: "active", executionMode: "assisted" });
    expect(account.token).toMatchObject({ kind: "personal", daysLeft: 30, expired: false, expiringSoon: false });
    // The response never contains the token or ciphertext.
    expect(JSON.stringify(res.body)).not.toMatch(/TOKEN-A|ciphertext|authTag/);

    const skills = body(await admin.get(`/api/v1/accounts/${accountId}/skills`)).data;
    expect(skills.map((s: { name: string }) => s.name).sort()).toEqual(["MySQL", "PHP", "Python"]);
    expect(skills.every((s: { state: string; enabled: boolean }) => s.state === "included" && s.enabled)).toBe(true);
  });

  it("stores the token encrypted, and keeps no personal profile data", async () => {
    const { rows } = await pool.query<{ ciphertext: string; iv: string; auth_tag: string; key_id: string }>("SELECT * FROM account_tokens WHERE account_id = $1", [accountId]);
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows[0]);
    expect(dump).not.toContain(TOKEN_A);
    expect(Buffer.from(rows[0]?.ciphertext ?? "", "base64").toString("utf8")).not.toContain("TOKEN-A");
    expect(rows[0]?.key_id).toBe("k1");
    const everything = JSON.stringify((await pool.query("SELECT * FROM freelancer_accounts")).rows);
    expect(everything).not.toMatch(/personal-username|private@example/);
  });

  it("reads only: the jobs projection for the profile, and one bid listed (limit 1) to prove the token may manage bids", () => {
    expect(fln.calls.length).toBeGreaterThan(0);
    for (const c of fln.calls) {
      if (c.path === "/api/users/0.1/self/") {
        expect(c.params).toEqual({ jobs: true });
      } else {
        expect(c.path).toBe("/api/projects/0.1/bids/");
        expect(c.params).toEqual({ bidders: [expect.any(Number)], limit: 1 });
      }
    }
  });

  it("connecting the same account again replaces the token instead of duplicating the account", async () => {
    const res = await admin.post("/api/v1/accounts").send({ token: TOKEN_A2 });
    expect(res.status).toBe(201);
    expect(body(res).data.id).toBe(accountId);
    const { rows } = await pool.query<{ revoked: boolean }>("SELECT revoked_at IS NOT NULL AS revoked FROM account_tokens WHERE account_id = $1 ORDER BY id", [accountId]);
    expect(rows.map((r) => r.revoked)).toEqual([true, false]);
    expect(Number((await pool.query("SELECT count(*) FROM freelancer_accounts")).rows[0].count)).toBe(1);
  });

  it("replacing a token refuses one that belongs to another Freelancer account", async () => {
    const res = await admin.put(`/api/v1/accounts/${accountId}/token`).send({ token: TOKEN_B });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain("TOKEN-B");
  });

  it("lists accounts with token status", async () => {
    const list = body(await admin.get("/api/v1/accounts")).data;
    expect(list).toHaveLength(1);
    expect(list[0].token.daysLeft).toBe(30);
  });

  it("updates account settings and validates them", async () => {
    const ok = await admin.patch(`/api/v1/accounts/${accountId}`).send({ label: "Renamed", bidAllowancePerMonth: 6, allowanceResetDay: 15, showExcludedSkillsInSearch: true });
    expect(ok.status).toBe(200);
    expect(body(ok).data).toMatchObject({ label: "Renamed", bidAllowancePerMonth: 6, allowanceResetDay: 15, showExcludedSkillsInSearch: true });
    expect((await admin.patch(`/api/v1/accounts/${accountId}`).send({ allowanceResetDay: 31 })).status).toBe(400);
    expect((await admin.patch(`/api/v1/accounts/${accountId}`).send({ status: "restricted" })).status).toBe(400);
    expect((await admin.patch(`/api/v1/accounts/${accountId}`).send({})).status).toBe(400);
  });
});

describe("tenant isolation", () => {
  it("another user cannot see, change or use the account, and cannot connect it either", async () => {
    const other = await login("other@example.com");
    expect(body(await other.get("/api/v1/accounts")).data).toEqual([]);
    for (const path of ["", "/skills", "/skill-sets", "/templates", "/template-categories", "/ai-templates", "/autobid", "/filters/bid", "/pricing", "/pricing/price-rules"]) {
      const res = await other.get(`/api/v1/accounts/${accountId}${path}`);
      expect(res.status, path).toBe(404);
    }
    expect((await other.patch(`/api/v1/accounts/${accountId}`).send({ label: "hijack" })).status).toBe(404);
    expect((await other.post(`/api/v1/accounts/${accountId}/skills/sync`)).status).toBe(404);
    expect((await other.put(`/api/v1/accounts/${accountId}/autobid`).send({ enabled: true })).status).toBe(404);
    // Only an administrator connects accounts, so an operator is refused outright.
    const connect = await other.post("/api/v1/accounts").send({ token: TOKEN_A });
    expect(connect.status).toBe(403);
    expect(JSON.stringify(connect.body)).not.toContain("TOKEN-A");
    // And even an administrator cannot give someone a Freelancer account that is already connected to another person.
    const otherId = (await container.services.users.findByEmail("other@example.com"))!.id;
    const stolen = await admin.post(`/api/v1/admin/users/${otherId}/accounts`).send({ token: TOKEN_A });
    expect(stolen.status).toBe(409);
    expect(JSON.stringify(stolen.body)).not.toContain("TOKEN-A");
  });

  it("returns 404 for an account that does not exist, and 400 for a malformed id", async () => {
    expect((await admin.get("/api/v1/accounts/999999")).status).toBe(404);
    expect((await admin.get("/api/v1/accounts/abc")).status).toBe(400);
  });
});

describe("skills", () => {
  const base = () => `/api/v1/accounts/${accountId}/skills`;

  it("toggles, excludes, orders and resets priority", async () => {
    expect(body(await admin.patch(`${base()}/9`).send({ enabled: false })).data).toMatchObject({ skillId: 9, enabled: false });
    expect(body(await admin.patch(`${base()}/9`).send({ enabled: true })).data.enabled).toBe(true);

    const order = await admin.put(`${base()}/priority`).send({ skillIds: [14, 3] });
    expect(order.status).toBe(200);
    const ranked = Object.fromEntries(body(order).data.map((s: { skillId: number; priority: number | null }) => [s.skillId, s.priority]));
    expect(ranked).toEqual({ 14: 1, 3: 2, 9: null });

    // Excluding a skill removes its priority and closes the gap.
    await admin.patch(`${base()}/14`).send({ state: "excluded" });
    const afterExclude = Object.fromEntries(body(await admin.get(base())).data.map((s: { skillId: number; priority: number | null }) => [s.skillId, s.priority]));
    expect(afterExclude).toEqual({ 14: null, 3: 1, 9: null });
    await admin.patch(`${base()}/14`).send({ state: "included" });

    expect((await admin.put(`${base()}/priority`).send({ skillIds: [3, 3] })).status).toBe(400);
    expect((await admin.put(`${base()}/priority`).send({ skillIds: [777] })).status).toBe(400);
    const reset = body(await admin.delete(`${base()}/priority`)).data;
    expect(reset.every((s: { priority: number | null }) => s.priority === null)).toBe(true);
  });

  it("adds an excluded skill by hand, refuses duplicates, deletes only manual skills", async () => {
    const add = await admin.post(base()).send({ skillId: 500, name: "WordPress" });
    expect(add.status).toBe(201);
    expect(body(add).data).toMatchObject({ skillId: 500, state: "excluded", source: "manual" });
    expect((await admin.post(base()).send({ skillId: 500, name: "WordPress" })).status).toBe(409);
    expect((await admin.delete(`${base()}/3`)).status).toBe(409);
    expect((await admin.delete(`${base()}/500`)).status).toBe(200);
    expect((await admin.delete(`${base()}/500`)).status).toBe(404);
  });

  it("sync adds new profile skills, removes dropped ones and never overrides an exclusion", async () => {
    await admin.post(base()).send({ skillId: 21, name: "Go", state: "excluded" });
    fln.profiles.set(TOKEN_A2, { id: 1001, jobs: [{ id: 3, name: "PHP (renamed)" }, { id: 21, name: "Go" }, { id: 40, name: "Rust" }] });
    const res = await admin.post(`${base()}/sync`);
    expect(res.status).toBe(200);
    expect(body(res).data).toEqual({ added: 1, removed: 2, unchanged: 2, total: 3 });
    const now = body(await admin.get(base())).data as { skillId: number; name: string; state: string }[];
    expect(now.map((s) => s.skillId).sort((a, b) => a - b)).toEqual([3, 21, 40]);
    expect(now.find((s) => s.skillId === 3)?.name).toBe("PHP (renamed)");
    expect(now.find((s) => s.skillId === 21)?.state).toBe("excluded");
    // Put the original profile back for later tests.
    fln.profiles.set(TOKEN_A2, { id: 1001, jobs: SKILLS });
    await admin.post(`${base()}/sync`);
    await admin.delete(`${base()}/21`);
  });
});

describe("skill sets", () => {
  const base = () => `/api/v1/accounts/${accountId}/skill-sets`;
  let id: number;

  it("creates, reads, updates and deletes (soft) a skill set", async () => {
    const created = await admin.post(base()).send({ name: "Web", skillIds: [3, 9] });
    expect(created.status).toBe(201);
    id = body(created).data.id;
    expect(body(created).data.skills.map((s: { name: string }) => s.name)).toEqual(["MySQL", "PHP"]);
    expect(body(await admin.put(`${base()}/${id}`).send({ name: "Web and data", skillIds: [3, 9, 14] })).data.skills).toHaveLength(3);
    expect((await admin.delete(`${base()}/${id}`)).status).toBe(200);
    expect((await admin.get(`${base()}/${id}`)).status).toBe(404);
    const { rows } = await pool.query("SELECT deleted_at FROM skill_sets WHERE id = $1", [id]);
    expect(rows[0].deleted_at).not.toBeNull();
  });

  it("only accepts included skills (PRD FR-021), rejects duplicate names, frees a deleted name", async () => {
    await admin.post(`/api/v1/accounts/${accountId}/skills`).send({ skillId: 600, name: "Excluded one", state: "excluded" });
    const bad = await admin.post(base()).send({ name: "Bad", skillIds: [3, 600] });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.error.details)).toContain("600");
    expect((await admin.post(base()).send({ name: "Dup", skillIds: [3] })).status).toBe(201);
    expect((await admin.post(base()).send({ name: "dup", skillIds: [9] })).status).toBe(409);
    const dup = body(await admin.get(base())).data.find((s: { name: string }) => s.name === "Dup");
    await admin.delete(`${base()}/${dup.id}`);
    expect((await admin.post(base()).send({ name: "Dup", skillIds: [9] })).status).toBe(201);
    await admin.delete(`/api/v1/accounts/${accountId}/skills/600`);
  });

  it("supports search, sort and pagination, and treats % and _ literally", async () => {
    for (const name of ["Alpha 100%", "Beta_one", "Gamma"]) await admin.post(base()).send({ name, skillIds: [3] });
    const page1 = await admin.get(`${base()}?sort=name&order=asc&pageSize=2&page=1`);
    expect(body(page1).meta).toMatchObject({ page: 1, pageSize: 2 });
    expect(body(page1).data).toHaveLength(2);
    expect(body(await admin.get(`${base()}?q=${encodeURIComponent("100%")}`)).data.map((s: { name: string }) => s.name)).toEqual(["Alpha 100%"]);
    expect(body(await admin.get(`${base()}?q=${encodeURIComponent("_one")}`)).data.map((s: { name: string }) => s.name)).toEqual(["Beta_one"]);
    expect((await admin.get(`${base()}?pageSize=1000`)).status).toBe(400);
  });
});

describe("template categories and templates", () => {
  const cats = () => `/api/v1/accounts/${accountId}/template-categories`;
  const tpls = () => `/api/v1/accounts/${accountId}/templates`;
  let categoryIds: number[] = [];

  it("creates the suggested categories once, in order (FR-031)", async () => {
    const res = await admin.post(`${cats()}/defaults`);
    expect(res.status).toBe(201);
    expect(body(res).data.map((c: { name: string; priority: number }) => `${c.priority}:${c.name}`)).toEqual(["1:Greeting", "2:Introduction", "3:Skill Showcase", "4:Portfolio", "5:Closing Line"]);
    categoryIds = body(res).data.map((c: { id: number }) => c.id);
    const again = await admin.post(`${cats()}/defaults`);
    expect(again.status).toBe(201);
    expect(body(again).data.map((c: { name: string }) => c.name)).toEqual(["Greeting", "Introduction", "Skill Showcase", "Portfolio", "Closing Line"]);
  });

  it("appends new categories at the lowest priority and rejects duplicate names", async () => {
    const res = await admin.post(cats()).send({ name: "Questions", includeInEveryBid: false });
    expect(body(res).data).toMatchObject({ priority: 6, includeInEveryBid: false });
    expect((await admin.post(cats()).send({ name: "questions" })).status).toBe(409);
    expect((await admin.delete(`${cats()}/${body(res).data.id}`)).status).toBe(200);
  });

  it("moves categories up and down, and stops at the ends (FR-033)", async () => {
    const names = async () => body(await admin.get(cats())).data.map((c: { name: string }) => c.name);
    await admin.post(`${cats()}/${categoryIds[1]}/move`).send({ direction: "up" });
    expect((await names()).slice(0, 2)).toEqual(["Introduction", "Greeting"]);
    await admin.post(`${cats()}/${categoryIds[1]}/move`).send({ direction: "up" });
    expect((await names())[0]).toBe("Introduction");
    await admin.post(`${cats()}/${categoryIds[1]}/move`).send({ direction: "down" });
    expect((await names()).slice(0, 2)).toEqual(["Greeting", "Introduction"]);
    expect((await admin.post(`${cats()}/${categoryIds[0]}/move`).send({ direction: "sideways" })).status).toBe(400);
  });

  it("creates templates, validating category, skills and wildcards", async () => {
    const good = await admin.post(tpls()).send({ categoryId: categoryIds[0], content: "Hello {{owner_first_name}}, I saw {{project_title}}.", skillIds: [3, 9] });
    expect(good.status).toBe(201);
    expect(body(good).data.skillIds).toEqual([3, 9]);
    const typo = await admin.post(tpls()).send({ categoryId: categoryIds[0], content: "Hi {{owner_nickname}}", skillIds: [3] });
    expect(typo.status).toBe(400);
    expect(JSON.stringify(typo.body.error.details)).toContain("owner_nickname");
    const links = await admin.post(tpls()).send({ categoryId: categoryIds[3], content: "See {{portfolio_links}}", skillIds: [3] });
    expect(links.status).toBe(400); // portfolio links exist only for AI templates
    expect((await admin.post(tpls()).send({ categoryId: 999999, content: "x", skillIds: [3] })).status).toBe(400);
    expect((await admin.post(tpls()).send({ categoryId: categoryIds[0], content: "x", skillIds: [] })).status).toBe(400);
    expect((await admin.post(tpls()).send({ categoryId: categoryIds[0], content: "x", skillIds: [12345] })).status).toBe(400);
  });

  it("lists with filters, updates, and soft-deletes", async () => {
    const second = await admin.post(tpls()).send({ categoryId: categoryIds[4], content: "Best regards, 100% committed", skillIds: [14] });
    const secondId = body(second).data.id;
    expect(body(await admin.get(`${tpls()}?categoryId=${categoryIds[4]}`)).data).toHaveLength(1);
    expect(body(await admin.get(`${tpls()}?skillId=14`)).data.map((t: { id: number }) => t.id)).toEqual([secondId]);
    expect(body(await admin.get(`${tpls()}?q=${encodeURIComponent("100%")}`)).data).toHaveLength(1);
    expect(body(await admin.get(`${tpls()}?sort=category&order=asc`)).data[0].categoryId).toBe(categoryIds[0]);
    const updated = await admin.put(`${tpls()}/${secondId}`).send({ categoryId: categoryIds[4], content: "Kind regards", skillIds: [3, 14] });
    expect(body(updated).data).toMatchObject({ content: "Kind regards", skillIds: [3, 14] });
    expect((await admin.delete(`${tpls()}/${secondId}`)).status).toBe(200);
    expect((await admin.get(`${tpls()}/${secondId}`)).status).toBe(404);
    expect((await pool.query("SELECT deleted_at FROM templates WHERE id = $1", [secondId])).rows[0].deleted_at).not.toBeNull();
  });

  it("deleting a category removes its templates and closes the priority gap", async () => {
    const res = await admin.delete(`${cats()}/${categoryIds[2]}`);
    expect(res.status).toBe(200);
    expect(body(await admin.get(cats())).data.map((c: { priority: number }) => c.priority)).toEqual([1, 2, 3, 4]);
  });
});

describe("AI templates", () => {
  const base = () => `/api/v1/accounts/${accountId}/ai-templates`;
  const valid = { wordCount: 120, content: "Write a friendly bid for {{project_title}} in {{country}}. Mention {{matching_job_skills}}.", portfolioLinks: ["https://me.example/work"], skillIds: [3, 9] };

  it("creates, lists, updates and deletes", async () => {
    const created = await admin.post(base()).send(valid);
    expect(created.status).toBe(201);
    const id = body(created).data.id;
    expect(body(await admin.get(base())).data).toHaveLength(1);
    expect(body(await admin.put(`${base()}/${id}`).send({ ...valid, wordCount: 200, content: "{{portfolio_links}} first" })).data.wordCount).toBe(200);
    expect((await admin.delete(`${base()}/${id}`)).status).toBe(200);
    expect((await admin.get(`${base()}/${id}`)).status).toBe(404);
  });

  it("keeps links out of the content (FR-053), validates links, word count and skills", async () => {
    expect((await admin.post(base()).send({ ...valid, content: "See https://me.example" })).status).toBe(400);
    expect((await admin.post(base()).send({ ...valid, portfolioLinks: ["javascript:alert(1)"] })).status).toBe(400);
    expect((await admin.post(base()).send({ ...valid, portfolioLinks: ["ftp://files.example"] })).status).toBe(400);
    expect((await admin.post(base()).send({ ...valid, wordCount: 5 })).status).toBe(400);
    expect((await admin.post(base()).send({ ...valid, skillIds: [999] })).status).toBe(400);
    expect((await admin.post(base()).send({ ...valid, content: "Hi {{owner_nickname}}" })).status).toBe(400);
  });
});

describe("autobid settings", () => {
  const base = () => `/api/v1/accounts/${accountId}/autobid`;

  it("starts off, with the recommended delay", async () => {
    const res = body(await admin.get(base())).data;
    expect(res).toMatchObject({ enabled: false, delaySeconds: 60, intervalSeconds: 60, timeLimitMinutes: null, bidsLimit: null, summary: "Autobidding is off" });
  });

  it("describes limits the way the PRD does, and restarts a limit when it is sent again", async () => {
    const time = body(await admin.put(base()).send({ enabled: true, timeLimitMinutes: 60 })).data;
    expect(time.summary).toBe("Will stop after 1 hour");
    expect(time.remainingMinutes).toBeGreaterThan(58);
    expect(body(await admin.put(base()).send({ bidsLimit: 10 })).data.summary).toBe("Will stop after 1 hour or 10 bids, whichever happens first");
    expect(body(await admin.put(base()).send({ timeLimitMinutes: null })).data.summary).toBe("Will stop after placing 10 bids");
    expect(body(await admin.put(base()).send({ bidsLimit: null })).data.summary).toBe("Will run until you turn it off");
    expect(body(await admin.put(base()).send({ timeLimitMinutes: 90, bidsLimit: 1 })).data.summary).toBe("Will stop after 1 hour 30 minutes or 1 bid, whichever happens first");
  });

  it("keeps fields that are left out, and re-sending a limit resets the counter (FR-076, FR-079)", async () => {
    await pool.query("UPDATE autobid_settings SET bids_placed = 3, bids_limit = 5 WHERE account_id = $1", [accountId]);
    const kept = body(await admin.put(base()).send({ delaySeconds: 30 })).data;
    expect(kept).toMatchObject({ delaySeconds: 30, bidsLimit: 5, bidsPlaced: 3, remainingBids: 2 });
    const reset = body(await admin.put(base()).send({ bidsLimit: 5 })).data;
    expect(reset).toMatchObject({ bidsLimit: 5, bidsPlaced: 0, remainingBids: 5 });
  });

  it("refuses to enable when a limit is already used up, or the account is not active", async () => {
    await pool.query("UPDATE autobid_settings SET enabled = false, bids_limit = 2, bids_placed = 2, time_limit_until = NULL, time_limit_minutes = NULL WHERE account_id = $1", [accountId]);
    const used = await admin.put(base()).send({ enabled: true });
    expect(used.status).toBe(412);
    expect(body(used).error.details.code).toBe("BIDS_LIMIT_REACHED");
    await pool.query("UPDATE autobid_settings SET bids_limit = NULL WHERE account_id = $1", [accountId]);
    await admin.patch(`/api/v1/accounts/${accountId}`).send({ status: "paused" });
    const paused = await admin.put(base()).send({ enabled: true });
    expect(paused.status).toBe(412);
    expect(body(paused).error.details.code).toBe("ACCOUNT_NOT_ACTIVE");
    await admin.patch(`/api/v1/accounts/${accountId}`).send({ status: "active" });
    expect(body(await admin.put(base()).send({ enabled: true })).data.enabled).toBe(true);
  });

  it("validates ranges", async () => {
    for (const bad of [{ delaySeconds: -1 }, { delaySeconds: 99999 }, { bidsLimit: 0 }, { timeLimitMinutes: 0 }, { enabled: "yes" }, {}]) {
      expect((await admin.put(base()).send(bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe("filters", () => {
  const base = (kind = "bid") => `/api/v1/accounts/${accountId}/filters/${kind}`;
  const full = {
    includeCountries: [],
    excludeCountries: ["pk", "PK", "in"],
    requirePaymentVerified: true,
    requireEmailVerified: true,
    requireDepositMade: false,
    requireIdentityVerified: false,
    minRating: 4.5,
    ratingWindow: "last12months",
    allowUnratedClients: false,
    minFixedUsd: 50,
    minHourlyUsd: 12.5,
    minMatchingSkills: 2,
    minMatchRatio: 0.34,
  };

  it("returns defaults that match the ingestor's, per kind", async () => {
    const d = body(await admin.get(base())).data;
    expect(d).toMatchObject({ kind: "bid", includeCountries: [], requirePaymentVerified: true, minRating: null, minFixedUsd: 30, minHourlyUsd: 10, minMatchingSkills: 1, minMatchRatio: 0 });
    expect(body(await admin.get(base("ai"))).data.kind).toBe("ai");
  });

  it("replaces a set, normalising countries; the two kinds are independent", async () => {
    const saved = body(await admin.put(base()).send(full)).data;
    expect(saved).toMatchObject({ excludeCountries: ["PK", "IN"], minRating: 4.5, minFixedUsd: 50, minHourlyUsd: 12.5, minMatchRatio: 0.34, ratingWindow: "last12months" });
    expect(body(await admin.get(base("ai"))).data.minRating).toBeNull();
  });

  it("rejects bad values and contradictory country lists", async () => {
    for (const bad of [{ ...full, includeCountries: ["US"], excludeCountries: ["us"] }, { ...full, minMatchRatio: 2 }, { ...full, minMatchingSkills: 0 }, { ...full, ratingWindow: "last_week" }, { ...full, includeCountries: ["USA"] }, { ...full, minFixedUsd: -1 }]) {
      expect((await admin.put(base()).send(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await admin.get(base("other"))).status).toBe(400);
  });
});

describe("pricing", () => {
  const base = () => `/api/v1/accounts/${accountId}/pricing`;

  it("has the PRD defaults and validates the percentages", async () => {
    expect(body(await admin.get(base())).data).toEqual({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
    expect(body(await admin.put(base()).send({ lowerPct: 70, higherPct: 90, defaultPeriodDays: 5 })).data).toEqual({ lowerPct: 70, higherPct: 90, defaultPeriodDays: 5 });
    expect((await admin.put(base()).send({ lowerPct: 90, higherPct: 70, defaultPeriodDays: 5 })).status).toBe(400);
    expect((await admin.put(base()).send({ lowerPct: 0, higherPct: 70, defaultPeriodDays: 5 })).status).toBe(400);
    expect((await admin.put(base()).send({ lowerPct: 70, higherPct: 90, defaultPeriodDays: 0 })).status).toBe(400);
  });

  it("replaces fixed price rules, rejecting duplicates and bad ranges", async () => {
    const rules = [
      { projectType: "fixed", budgetMinUsd: 250, budgetMaxUsd: 750, priceUsd: 600 },
      { projectType: "hourly", budgetMinUsd: 10, budgetMaxUsd: 30, priceUsd: 25.5 },
    ];
    expect(body(await admin.put(`${base()}/price-rules`).send({ rules })).data).toEqual(rules.sort((a, b) => a.projectType.localeCompare(b.projectType)));
    expect((await admin.put(`${base()}/price-rules`).send({ rules: [rules[0], rules[0]] })).status).toBe(400);
    expect((await admin.put(`${base()}/price-rules`).send({ rules: [{ ...rules[0], budgetMinUsd: 900 }] })).status).toBe(400);
    expect((await admin.put(`${base()}/price-rules`).send({ rules: [{ ...rules[0], priceUsd: 0 }] })).status).toBe(400);
    expect(body(await admin.get(`${base()}/price-rules`)).data).toHaveLength(2); // a rejected request changes nothing
    expect(body(await admin.put(`${base()}/price-rules`).send({ rules: [] })).data).toEqual([]);
  });

  it("replaces period rules", async () => {
    const rules = [
      { lowerPriceUsd: 0, higherPriceUsd: 100, days: 3 },
      { lowerPriceUsd: 101, higherPriceUsd: 500, days: 7 },
    ];
    expect(body(await admin.put(`${base()}/period-rules`).send({ rules })).data).toEqual(rules);
    expect((await admin.put(`${base()}/period-rules`).send({ rules: [{ lowerPriceUsd: 5, higherPriceUsd: 1, days: 3 }] })).status).toBe(400);
    expect((await admin.put(`${base()}/period-rules`).send({ rules: [{ lowerPriceUsd: 1, higherPriceUsd: 5, days: 0 }] })).status).toBe(400);
  });
});

describe("token expiry (PRD FR-162)", () => {
  it("shows the 5-day warning, pauses the account when the date passes, and a new token resumes it", async () => {
    await pool.query("UPDATE account_tokens SET expires_at = now() + interval '3 days' WHERE account_id = $1 AND revoked_at IS NULL", [accountId]);
    expect(body(await admin.get(`/api/v1/accounts/${accountId}`)).data.token).toMatchObject({ daysLeft: 3, expiringSoon: true, expired: false });

    await pool.query("UPDATE account_tokens SET expires_at = now() - interval '1 minute' WHERE account_id = $1 AND revoked_at IS NULL", [accountId]);
    const sync = await admin.post(`/api/v1/accounts/${accountId}/skills/sync`);
    expect(sync.status).toBe(412);
    expect(body(sync).error.details.code).toBe("TOKEN_EXPIRED");
    const account = body(await admin.get(`/api/v1/accounts/${accountId}`)).data;
    expect(account).toMatchObject({ status: "token_expired" });
    expect(account.token.expired).toBe(true);

    expect((await admin.patch(`/api/v1/accounts/${accountId}`).send({ status: "active" })).status).toBe(412);
    const resumed = await admin.put(`/api/v1/accounts/${accountId}/token`).send({ token: TOKEN_A });
    expect(resumed.status).toBe(200);
    expect(body(resumed).data).toMatchObject({ status: "active", pausedReason: null });
    expect(body(resumed).data.token.daysLeft).toBe(30);
    expect((await admin.post(`/api/v1/accounts/${accountId}/skills/sync`)).status).toBe(200);
  });

  it("a 401 from Freelancer pauses the account too", async () => {
    fln.revoked.add(TOKEN_A);
    const res = await admin.post(`/api/v1/accounts/${accountId}/skills/sync`);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("TOKEN-A");
    expect(body(await admin.get(`/api/v1/accounts/${accountId}`)).data.status).toBe("token_expired");
    fln.revoked.delete(TOKEN_A);
  });
});

describe("audit and secrecy", () => {
  it("records security-relevant actions without secrets", async () => {
    const { rows } = await pool.query<{ action: string; details: unknown }>("SELECT action, details FROM audit_log ORDER BY id");
    const actions = new Set(rows.map((r) => r.action));
    for (const expected of ["account.connected", "token.replaced", "token.expired", "skills.synced", "autobid.updated", "filters.updated", "pricing.updated", "auth.login", "auth.login_failed", "auth.login_throttled", "auth.password_changed"]) {
      expect(actions.has(expected), expected).toBe(true);
    }
    expect(JSON.stringify(rows)).not.toMatch(/TOKEN-[AB]|correct horse|another long/);
  });

  it("no token, password or session id appears anywhere in the logs of this whole run", () => {
    const text = log.text();
    expect(text.length).toBeGreaterThan(1000);
    for (const secret of [TOKEN_A, TOKEN_A2, TOKEN_B, PASSWORD, NEW_PASSWORD, "BAD-TOKEN-NOT-KNOWN", "personal-username", "private@example.com"]) {
      expect(text, secret).not.toContain(secret);
    }
    expect(text).not.toMatch(/bp_sid=[A-Za-z0-9_-]{43}/);
  });
});
