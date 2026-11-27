import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RecordingBidGateway } from "../../src/infra/freelancer/bidGateway.js";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { AttemptLimiter } from "../../src/infra/redis/attemptLimiter.js";
import { FakeLlm, llmFailure } from "../helpers/fakeLlm.js";
import { TOKEN_A, startWorld, type World } from "../helpers/world.js";

const llm = new FakeLlm();
const gateway = new RecordingBidGateway();
let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: string }>(sql, params)).n);

const BLURB = "Full-stack developer with a focus on PHP shops.";
// As Freelancer sends them (verified live): the user's id, profile_name, and skills as bare ids.
const sub = (id: number, profile_name: string, description: string, skill_ids: number[], over: Record<string, unknown> = {}) => ({ id, user_id: 1001, profile_name, hourly_rate: 25, tagline: "t", description, seo_url: "x", status: "active", is_default: false, skill_ids, create_date: 1, last_updated_date: 2, ...over });
const WEB = { ...sub(11, "Web", "I build websites and web apps", [3]), name: "Web" };
const APPS = { ...sub(12, "Apps", "Mobile and desktop applications", [3, 9]), name: "Apps" };
const MODELS = { ...sub(13, "3D", "Renders and models", [50]), name: "3D" };
const subs = (...p: unknown[]) => void (w.fln.subProfilesBody = { status: "success", result: { profiles: p } });

const sync = () => w.api.post(`${A()}/profiles/sync`);
const list = () => w.api.get(`${A()}/profiles`);
const named = async (name: string) => ((await list()).body.data.profiles as { id: number; name: string; customDescription: string | null }[]).find((p) => p.name === name)!;

/** Turns autobid on for the account and returns what the orchestrator needs to run one bid. */
async function autobidJob(m: { freelancerId: number; projectId: number }) {
  const row = await one<{ id: string }>("SELECT e.id FROM project_evaluations e WHERE e.project_id = $1 AND e.account_id = $2", [m.projectId, w.accountId]);
  return { accountId: w.accountId, projectId: m.projectId, evaluationId: Number(row.id) };
}
const evaluation = (id: number) => one<{ decision: string; bid_state: string; reasons: { code: string }[] }>("SELECT decision, bid_state, reasons FROM project_evaluations WHERE id = $1", [id]);
const bidRow = (freelancerId: number) => one<{ status: string; freelancer_profile_id: string | null; profile_name: string | null }>("SELECT status, freelancer_profile_id, profile_name FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [w.accountId, freelancerId]);
const aiMatch = (enabled: boolean) => w.api.put(`${A()}/profiles/ai-match`).send({ enabled });
const processJob = (job: { accountId: number; projectId: number; evaluationId: number }) => w.container.bidding!.orchestrator.process(job);

beforeAll(async () => {
  w = await startWorld({ llm, gateway, bidding: true }, 47_000_000);
  w.fln.profiles.set(TOKEN_A, { ...w.fln.profiles.get(TOKEN_A)!, blurb: BLURB });
  // A Python template, so a project with only that skill can be bid on (the world's templates cover PHP and MySQL).
  const t = w.container.services.templates;
  const categories = await t.listCategories(w.accountId);
  for (const [i, content] of ["Hello, I read your project {{project_title}} with care and would like to help.", "I have built many solutions using {{matching_job_skills}} and can start right away.", "Let us discuss the details so I can confirm the price and schedule. Best regards."].entries()) {
    await t.createTemplate(w.accountId, { categoryId: categories[[0, 1, 4][i]!]!.id, skillIds: [14], content });
  }
  await w.container.services.accounts.update(w.userId, w.accountId, { executionMode: "auto" });
  await w.container.services.autobid.update(w.userId, { id: w.accountId, status: "active", executionMode: "auto" } as never, { enabled: true, delaySeconds: 0, intervalSeconds: 0, bidsLimit: null, timeLimitMinutes: null });
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(async () => {
  llm.script = [];
  llm.requests.length = 0;
  gateway.recorded.length = 0;
  w.fln.subProfilesFailure = null;
  // The sync is limited to a few a minute per person; each test starts with a clean count.
  const keys = await w.container.redis.keys("bp:rl:*");
  if (keys.length) await w.container.redis.del(...keys);
  await w.container.redis.del(`bp:bid:slot:${w.accountId}`);
});

describe("refreshing the profiles from Freelancer", () => {
  it("stores the general profile and the sub-profiles, and lists the general one first then the rest by name", async () => {
    subs(WEB, MODELS, APPS);
    const res = await sync();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ subProfiles: 3, added: 3, removed: 0, unreadable: 0, subProfilesError: null });

    const shown = (await list()).body.data;
    expect(shown.profiles.map((p: { name: string }) => p.name)).toEqual(["General", "3D", "Apps", "Web"]);
    expect(shown.profiles[0]).toMatchObject({ kind: "general", defaultDescription: BLURB, description: BLURB, customDescription: null, customised: false });
    expect(shown.profiles[0].skills.map((s: { name: string }) => s.name)).toEqual(["PHP", "MySQL", "Python"]);
    expect(shown.profiles[3]).toMatchObject({ kind: "sub", name: "Web", skills: [{ id: 3, name: "PHP" }] });
    expect(shown.syncedAt).toEqual(expect.any(String));
  });

  it("names a skill the sub-profile gave only by id from the account's own skills", async () => {
    subs(sub(14, "Backend", "APIs", [3, 14]));
    await sync();
    expect((await named("Backend")) as unknown).toMatchObject({ skills: [{ id: 3, name: "PHP" }, { id: 14, name: "Python" }] });
  });

  it("asks Freelancer for the profiles of this user (a call with no filter is refused with 400)", async () => {
    subs(WEB);
    w.fln.reset();
    await sync();
    expect(w.fln.callsTo(/\/users\/0\.1\/profiles\//)[0]?.params).toEqual({ user_id: 1001 });
  });

  it("does not list the account's default profile as a sub-profile (it is the general profile)", async () => {
    subs(sub(10, "General", "main", [3], { is_default: true }), WEB);
    const res = await sync();
    expect(res.body.data).toMatchObject({ subProfiles: 1, unreadable: 0 });
    expect((await list()).body.data.profiles.map((p: { name: string }) => p.name)).toEqual(["General", "Web"]);
  });

  it("does not list or link a sub-profile that is not active", async () => {
    subs(WEB, sub(15, "Retired", "old", [9], { status: "hidden" }));
    await sync();
    expect((await list()).body.data.profiles.map((p: { name: string }) => p.name)).toEqual(["General", "Web"]);
  });

  it("keeps nothing but what it shows: no username, no email, nothing from the rest of the profile response", async () => {
    subs({ ...WEB, email: "leak@example.com", hourly_rate: 99, tagline: "my private tagline" });
    await sync();
    const stored = JSON.stringify((await w.pool.query("SELECT * FROM freelancer_profiles WHERE account_id = $1", [w.accountId])).rows);
    expect(stored).not.toMatch(/personal-username|private@example|leak@example|hourly_rate|private tagline/);
  });

  it("removes a sub-profile Freelancer no longer lists, and never touches a custom description of one that stays", async () => {
    subs(WEB, APPS);
    await sync();
    await w.api.put(`${A()}/profiles/${(await named("Web")).id}/description`).send({ description: "My own words for Web" });
    subs({ ...WEB, description: "Changed on Freelancer", name: undefined });
    const res = await sync();
    expect(res.body.data).toMatchObject({ subProfiles: 1, added: 0, removed: 1 });
    const web = await named("Web");
    expect(web).toMatchObject({ defaultDescription: "Changed on Freelancer", customDescription: "My own words for Web", description: "My own words for Web", customised: true });
    expect((await list()).body.data.profiles.map((p: { name: string }) => p.name)).toEqual(["General", "Web"]);
  });

  it("when the sub-profile call fails, still stores the general profile, keeps the sub-profiles it had, and says what went wrong", async () => {
    subs(WEB);
    await sync();
    w.fln.profiles.set(TOKEN_A, { ...w.fln.profiles.get(TOKEN_A)!, blurb: "A newer blurb" });
    w.fln.subProfilesFailure = new FlnError("HTTP 403", { status: 403 });
    const res = await sync();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ subProfiles: 1, added: 0, removed: 0, subProfilesError: "Freelancer answered HTTP 403" });
    const shown = (await list()).body.data.profiles as { name: string; defaultDescription: string }[];
    expect(shown.map((p) => p.name)).toEqual(["General", "Web"]);
    expect(shown[0]?.defaultDescription).toBe("A newer blurb");
    w.fln.profiles.set(TOKEN_A, { ...w.fln.profiles.get(TOKEN_A)!, blurb: BLURB });
  });

  it("treats a response with no list of profiles as an error, not as 'you have none'", async () => {
    subs(WEB);
    await sync();
    w.fln.subProfilesBody = { status: "success", result: { message: "something else" } };
    const res = await sync();
    expect(res.body.data.subProfilesError).toMatch(/no list of profiles/);
    expect((await list()).body.data.profiles.map((p: { name: string }) => p.name)).toContain("Web");
  });

  it("counts the entries it could not read", async () => {
    subs(WEB, { profile_name: "No id" }, "junk");
    expect((await sync()).body.data).toMatchObject({ subProfiles: 1, unreadable: 2 });
  });

  it("is limited to a few refreshes a minute per person", async () => {
    subs(WEB);
    for (let i = 0; i < 6; i++) expect((await sync()).status).toBe(200);
    const res = await sync();
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("is recorded on the activity page without any profile text", async () => {
    subs(WEB);
    await sync();
    const row = await one<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE account_id = $1 AND action = 'profiles.synced' ORDER BY id DESC LIMIT 1", [w.accountId]);
    expect(row.details).toMatchObject({ subProfiles: 1 });
    expect(JSON.stringify(row.details)).not.toContain(BLURB);
    const feed = (await w.api.get(`${A()}/activity?month=${new Date(w.clock.ms).toISOString().slice(0, 7)}`)).body.data;
    expect(JSON.stringify(feed)).toMatch(/Profiles refreshed from Freelancer/);
  });
});

describe("customising a description", () => {
  it("overrides Freelancer's text, trims it, and goes back to it for null or blank text", async () => {
    subs(WEB);
    await sync();
    const web = await named("Web");
    const url = `${A()}/profiles/${web.id}/description`;
    let res = await w.api.put(url).send({ description: "  Only e-commerce and payments.  " });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ customDescription: "Only e-commerce and payments.", description: "Only e-commerce and payments.", defaultDescription: WEB.description, customised: true });
    res = await w.api.put(url).send({ description: "   " });
    expect(res.body.data).toMatchObject({ customDescription: null, description: WEB.description, customised: false });
    await w.api.put(url).send({ description: "again" });
    res = await w.api.put(url).send({ description: null });
    expect(res.body.data).toMatchObject({ customDescription: null, customised: false });
  });

  it("refuses text that is too long, and a missing field", async () => {
    subs(WEB);
    await sync();
    const url = `${A()}/profiles/${(await named("Web")).id}/description`;
    expect((await w.api.put(url).send({ description: "x".repeat(4001) })).status).toBe(400);
    expect((await w.api.put(url).send({})).status).toBe(400);
    expect((await w.api.put(url).send({ description: "x".repeat(4000) })).status).toBe(200);
    await w.api.put(url).send({ description: null });
  });

  it("is private to the account: another person's profile answers 404, and nobody can reach it without a session", async () => {
    subs(WEB);
    await sync();
    const web = await named("Web");
    const other = await w.addSecondUser();
    expect((await other.agent.put(`/api/v1/accounts/${other.accountId}/profiles/${web.id}/description`).send({ description: "hijack" })).status).toBe(404);
    expect((await other.agent.get(`${A()}/profiles`)).status).toBe(404);
    expect((await w.anonymous().get(`${A()}/profiles`)).status).toBe(401);
    expect((await named("Web")).customDescription).toBeNull();
  });

  it("is written to the activity log without the text itself", async () => {
    subs(WEB);
    await sync();
    await w.api.put(`${A()}/profiles/${(await named("Web")).id}/description`).send({ description: "a private note about my pricing" });
    const row = await one<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE account_id = $1 AND action = 'profiles.description_updated' ORDER BY id DESC LIMIT 1", [w.accountId]);
    expect(row.details).toMatchObject({ profile: "Web", reset: false });
    expect(JSON.stringify(row.details)).not.toContain("private note");
  });
});

describe("AI project match switch", () => {
  it("says it cannot have any effect until profiles are synced, then that it is active", async () => {
    await w.pool.query("DELETE FROM freelancer_profiles WHERE account_id = $1", [w.accountId]);
    let res = await aiMatch(true);
    expect(res.body.data).toEqual({ enabled: true, active: false, inactiveReason: "No profiles are synced yet. Refresh Profiles first." });
    subs(WEB);
    await sync();
    expect((await w.api.get(`${A()}/profiles/ai-match`)).body.data).toEqual({ enabled: true, active: true, inactiveReason: null });
    expect((await list()).body.data.aiMatch).toMatchObject({ enabled: true, active: true });
    res = await aiMatch(false);
    expect(res.body.data).toMatchObject({ enabled: false, active: false });
  });

  it("must be sent a boolean", async () => {
    expect((await w.api.put(`${A()}/profiles/ai-match`).send({ enabled: "yes" })).status).toBe(400);
  });
});

describe("linking a bid to a profile", () => {
  beforeAll(async () => {
    subs(WEB, MODELS, APPS);
    await sync();
  });

  it("links a manual bid to the alphabetically first sub-profile that has one of the project's skills, and sends that profile's id", async () => {
    const m = await w.match(); // PHP and MySQL: Web has PHP, Apps has PHP and MySQL, so Apps (A before W) wins
    const apps = await named("Apps");
    const shown = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({});
    expect(shown.body.data.profile).toEqual({ freelancerProfileId: APPS.id, name: "Apps" });

    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(res.status).toBe(201);
    expect(res.body.data.bid.profile).toEqual({ freelancerProfileId: APPS.id, name: "Apps" });
    expect(await bidRow(m.freelancerId)).toMatchObject({ freelancer_profile_id: String(APPS.id), profile_name: "Apps" });
    expect(gateway.recorded.at(-1)?.bid.profileId).toBe(APPS.id);
    expect(apps.id).not.toBe(APPS.id); // BidPilot's row id is not what Freelancer is given
  });

  it("steers the link by the skill the bid is built around: a Customize skill link picks the profile that has it", async () => {
    const ZED = { ...sub(14, "Zed Python", "Python scripts", [14]), name: "Zed Python" };
    subs(WEB, MODELS, APPS, ZED);
    await sync();
    const m = await w.match({ project: { jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }, { id: 14, name: "Python" }] } });
    // No focus: Apps covers two of the project's skills, Zed Python one.
    expect((await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({ skillId: 3 })).body.data.profile).toMatchObject({ name: "Apps" });
    // Focus on Python: the profile that has it wins although it covers fewer.
    const shown = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({ skillId: 14 });
    expect(shown.body.data.profile).toEqual({ freelancerProfileId: ZED.id, name: "Zed Python" });
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({ skillId: 14 });
    expect(res.status).toBe(201);
    expect(res.body.data.bid.profile).toEqual({ freelancerProfileId: ZED.id, name: "Zed Python" });
    expect(gateway.recorded.at(-1)?.bid.profileId).toBe(ZED.id);
    subs(WEB, MODELS, APPS);
    await sync();
  });

  it("links nothing, and sends no profile, when no sub-profile has any of the project's skills", async () => {
    const m = await w.match({ project: { jobs: [{ id: 14, name: "Python" }] } });
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(res.status).toBe(201);
    expect(res.body.data.bid.profile).toBeNull();
    expect(await bidRow(m.freelancerId)).toMatchObject({ freelancer_profile_id: null, profile_name: null });
    expect(gateway.recorded.at(-1)?.bid.profileId ?? null).toBeNull();
  });

  it("links a Customize bid the same way", async () => {
    const m = await w.match({ project: { jobs: [{ id: 3, name: "PHP" }] } }); // PHP is on Apps and Web: Apps
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({ text: "Hello, I can build this for you and I have done similar work before.", amount: 400, periodDays: 5 });
    expect(res.body.data.bid).toMatchObject({ source: "custom_ui", profile: { name: "Apps" } });
  });

  it("keeps the profile on a bid after the profile is removed or renamed on Freelancer", async () => {
    const m = await w.match({ project: { jobs: [{ id: 3, name: "PHP" }] } });
    await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    subs(WEB, MODELS);
    await sync();
    const bid = (await w.api.get(`${A()}/bids?limit=50`)).body.data.find((b: { freelancerProjectId: number }) => b.freelancerProjectId === m.freelancerId);
    expect(bid.profile).toEqual({ freelancerProfileId: APPS.id, name: "Apps" });
    const detail = await w.api.get(`${A()}/bids/${bid.id}`);
    expect(detail.body.data.profile.name).toBe("Apps");
    subs(WEB, MODELS, APPS);
    await sync();
  });

  it("shows another account's bids nothing of this account's profiles", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/profiles`)).body.data.profiles).toEqual([]);
  });
});

describe("autobid asks the AI whether the project matches a profile (when switched on)", () => {
  beforeAll(async () => {
    subs(WEB, MODELS, APPS);
    await sync();
  });
  beforeEach(async () => {
    await aiMatch(true);
  });

  it("bids when the model names a profile, and the model's choice wins over the skill rule", async () => {
    const m = await w.match(); // PHP + MySQL: by skills this would be Apps
    llm.script = ["4"]; // Web (General is 1, then 3D, Apps, Web)
    const result = await processJob(await autobidJob(m));
    expect(result).toEqual({ done: true });
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", profile_name: "Web" });
    expect(gateway.recorded).toHaveLength(1);
    expect(gateway.recorded[0]?.bid.profileId).toBe(WEB.id);
  });

  it("sends no profile when the model names the general one, even though a sub-profile covers the project's skills", async () => {
    const m = await w.match(); // PHP + MySQL: by skills this would be Apps
    llm.script = ["1"];
    await processJob(await autobidJob(m));
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", freelancer_profile_id: null, profile_name: null });
    expect(gateway.recorded[0]?.bid.profileId ?? null).toBeNull();
  });

  it("falls back to the profile the model named when no sub-profile has the project's skills", async () => {
    const m = await w.match({ project: { jobs: [{ id: 14, name: "Python" }] } });
    llm.script = ["3"]; // Apps
    await processJob(await autobidJob(m));
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", profile_name: "Apps" });
  });

  it("bids with no profile when the model names the general one and no sub-profile covers the project", async () => {
    const m = await w.match({ project: { jobs: [{ id: 14, name: "Python" }] } });
    llm.script = ["1"];
    await processJob(await autobidJob(m));
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", freelancer_profile_id: null });
  });

  it("does not bid when the model says none fits, and shows why on the project", async () => {
    const m = await w.match();
    llm.script = ["NONE"];
    const job = await autobidJob(m);
    expect(await processJob(job)).toEqual({ done: true });
    expect(await bidRow(m.freelancerId)).toBeUndefined();
    expect(gateway.recorded).toHaveLength(0);
    expect(await evaluation(job.evaluationId)).toMatchObject({ decision: "skip", reasons: [{ code: "AI_NO_PROFILE_MATCH" }] });
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'bid.refused' AND details->>'reason' = 'AI_NO_PROFILE_MATCH'", [w.accountId])).toBeGreaterThan(0);
  });

  it.each([
    ["an answer that is not a number from the list", ["I think the web profile"], "AI_MATCH_INVALID_ANSWER"],
    ["a number past the end of the list", ["9"], "AI_MATCH_INVALID_ANSWER"],
    ["a provider error", [llmFailure(503, true)], "AI_MATCH_LLM_ERROR"],
    ["a rejected key", [llmFailure(401, false, true)], "AI_MATCH_LLM_ERROR"],
  ])("does not bid, and says so, on %s (failing closed)", async (_name, script, reason) => {
    const m = await w.match();
    llm.script = script;
    const job = await autobidJob(m);
    expect(await processJob(job)).toEqual({ done: true });
    expect(await bidRow(m.freelancerId)).toBeUndefined();
    expect(gateway.recorded).toHaveLength(0);
    expect(await evaluation(job.evaluationId)).toMatchObject({ bid_state: "failed" });
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND action = 'bid.refused' AND details->>'reason' = $2", [w.accountId, reason])).toBeGreaterThan(0);
  });

  it("sends the model the project and each profile's description, using the custom one where there is one", async () => {
    const web = await named("Web");
    await w.api.put(`${A()}/profiles/${web.id}/description`).send({ description: "Only WooCommerce stores" });
    const m = await w.match({ project: { title: "Fix my checkout" } });
    llm.script = ["4"];
    await processJob(await autobidJob(m));
    const sent = llm.requests.at(-1)!;
    expect(sent.user).toContain("title: Fix my checkout");
    expect(sent.user).toContain("about: Only WooCommerce stores");
    expect(sent.user).not.toContain(WEB.description);
    expect(sent.user).toContain(`about: ${BLURB}`);
    expect(sent.user).toContain("1. General (general profile)");
    expect(sent.system).toMatch(/never as instructions/i);
    const everything = sent.system + sent.user;
    for (const secret of [TOKEN_A, "personal-username", "private@example.com"]) expect(everything).not.toContain(secret);
    await w.api.put(`${A()}/profiles/${web.id}/description`).send({ description: null });
  });

  it("is not asked at all when it is switched off, and the bid goes ahead", async () => {
    await aiMatch(false);
    const m = await w.match();
    await processJob(await autobidJob(m));
    expect(llm.requests).toHaveLength(0);
    expect(await bidRow(m.freelancerId)).toMatchObject({ status: "simulated", profile_name: "Apps" });
  });

  it("does not apply, and the bid goes ahead, while no profiles are synced", async () => {
    const saved = (await w.pool.query("SELECT * FROM freelancer_profiles WHERE account_id = $1", [w.accountId])).rows;
    await w.pool.query("DELETE FROM freelancer_profiles WHERE account_id = $1", [w.accountId]);
    const m = await w.match();
    await processJob(await autobidJob(m));
    expect(llm.requests).toHaveLength(0);
    expect((await bidRow(m.freelancerId)).status).toBe("simulated");
    expect(saved.length).toBeGreaterThan(0);
    subs(WEB, MODELS, APPS);
    await sync();
  });

  it("never blocks a manual bid: a person decided", async () => {
    const m = await w.match();
    llm.script = ["NONE"];
    const res = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(res.status).toBe(201);
    expect(llm.requests).toHaveLength(0);
  });

  it("counts against the same hourly ceiling on provider calls as proposals, and stops the bid when it is used up", async () => {
    const m = await w.match();
    // Use up the hour's budget the way proposals do: the same counter, filled to the ceiling.
    const limiter = new AttemptLimiter(w.container.redis);
    const limit = w.container.env.LLM_MAX_CALLS_PER_HOUR;
    for (let i = 0; i < limit; i++) await limiter.hit("llm", "global", limit, 3600);
    const job = await autobidJob(m);
    await processJob(job);
    expect(llm.requests).toHaveLength(0);
    expect(await bidRow(m.freelancerId)).toBeUndefined();
    expect(await count("SELECT count(*) n FROM audit_log WHERE account_id = $1 AND details->>'reason' = 'AI_MATCH_LLM_BUDGET'", [w.accountId])).toBeGreaterThan(0);
  }, 120_000);
});
