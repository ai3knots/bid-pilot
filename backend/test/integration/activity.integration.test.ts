import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EMAIL, PASSWORD, startWorld, type World } from "../helpers/world.js";

let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
// Audit rows are stamped by the database clock, so the tests ask for the month that clock is in.
const thisMonth = () => new Date().toISOString().slice(0, 7);

interface Item {
  id: number;
  at: string;
  action: string;
  importance: "important" | "other";
  kind: string;
  message: string;
  details: Record<string, unknown>;
}
// An entry is written just after the response that caused it is sent, so a read straight afterwards waits a moment.
const settle = () => new Promise((r) => setTimeout(r, 120));
const activity = async (query = "", agent = w.api, account = w.accountId) => {
  await settle();
  const res = await agent.get(`/api/v1/accounts/${account}/activity?month=${thisMonth()}${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { items: res.body.data as Item[], meta: res.body.meta as { month: string; nextCursor: string | null } };
};
const messages = async (query = "") => (await activity(query)).items.map((i) => i.message);

beforeAll(async () => {
  w = await startWorld({}, 47_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("what the Activity page shows", () => {
  it("lists the login that started the session, as a person would read it", async () => {
    const { items } = await activity();
    const login = items.find((i) => i.action === "auth.login");
    expect(login).toMatchObject({ message: "Logged in using password", kind: "login", importance: "other" });
    expect(Date.parse(login!.at)).toBeGreaterThan(0);
  });

  it("records changes to templates, categories, skill sets, skills, filters and pricing, and words each", async () => {
    const categories = (await w.api.get(`${A()}/template-categories`)).body.data as { id: number }[];
    const made = await w.api.post(`${A()}/templates`).send({ categoryId: categories[1]!.id, skillIds: [3], content: "I can do {{Matching Job Skills}} work quickly and well." });
    const id = made.body.data.id as number;
    await w.api.put(`${A()}/templates/${id}`).send({ categoryId: categories[1]!.id, skillIds: [3, 9], content: "I can do {{Matching Job Skills}} work quickly and well, today." });
    await w.api.delete(`${A()}/templates/${id}`);
    await w.api.post(`${A()}/template-categories`).send({ name: "Bonus", includeInEveryBid: false });
    await w.api.post(`${A()}/skill-sets`).send({ name: "Web", skillIds: [3, 9] });
    await w.api.patch(`${A()}/skills`).send({ skillIds: [14], enabled: false });
    await w.api.post(`${A()}/skills/sync`);
    await w.api.patch(`${A()}/filters/ai`).send({ minFixedUsd: 50 });
    await w.api.put(`${A()}/pricing`).send({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 8 });
    await w.api.put(`${A()}/pricing`).send({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });

    const all = await messages("&limit=100");
    for (const expected of ["Template added", "Template changed", "Template deleted", "Template category added", "Skill set added", "1 skill switched off", "AI filters changed", "Pricing settings changed"]) {
      expect(all, expected).toContain(expected);
    }
    expect(all.some((m) => m.startsWith("Skills synced from Freelancer"))).toBe(true);
    const template = (await activity("&limit=100")).items.find((i) => i.action === "template.updated")!;
    expect(template.details).toEqual({ id }); // only the id: never the text of the template
    await w.api.patch(`${A()}/skills`).send({ skillIds: [14], enabled: true });
  });

  it("records turning autobid on and off as important, and a settings change as ordinary", async () => {
    await w.api.put(`${A()}/autobid`).send({ enabled: true });
    await w.api.put(`${A()}/autobid`).send({ delaySeconds: 90 });
    await w.api.put(`${A()}/autobid`).send({ enabled: false });
    const autobid = (await activity("&limit=100")).items.filter((i) => i.action === "autobid.updated");
    expect(autobid.map((i) => [i.message, i.importance]).slice(0, 3)).toEqual([
      ["Auto bidding turned off", "important"],
      ["Auto bidding settings changed", "other"],
      ["Auto bidding turned on", "important"],
    ]);
    expect(autobid[0]!.kind).toBe("bidding");
  });

  it("the Important tab keeps the important ones and the Other tab the rest, with nothing in both", async () => {
    const important = (await activity("&importance=important&limit=100")).items;
    const other = (await activity("&importance=other&limit=100")).items;
    const everything = (await activity("&limit=100")).items;
    expect(important.every((i) => i.importance === "important")).toBe(true);
    expect(other.every((i) => i.importance === "other")).toBe(true);
    expect(important.map((i) => i.id).filter((id) => other.some((o) => o.id === id))).toEqual([]);
    expect(important.length + other.length).toBe(everything.length);
    expect(important.map((i) => i.message)).toEqual(expect.arrayContaining(["Auto bidding turned on", "Auto bidding turned off"]));
    expect(other.map((i) => i.message)).toContain("Auto bidding settings changed");
  });

  it("records a logout against the person who logged out", async () => {
    const session = w.anonymous();
    expect((await session.post("/api/v1/auth/login").send({ email: ADMIN_EMAIL, password: PASSWORD })).status).toBe(200);
    expect((await session.post("/api/v1/auth/logout")).status).toBe(200);
    const logouts = (await activity("&limit=100")).items.filter((i) => i.action === "auth.logout");
    expect(logouts).toHaveLength(1);
    expect(logouts[0]).toMatchObject({ message: "Logged out", kind: "logout" });
  });

  it("does not record a request that failed, or one that only previews", async () => {
    const before = (await activity("&limit=100")).items.length;
    const categories = (await w.api.get(`${A()}/template-categories`)).body.data as { id: number }[];
    expect((await w.api.post(`${A()}/templates`).send({ categoryId: categories[0]!.id, skillIds: [3], content: "Dear {{Client Budget}}" })).status).toBe(400);
    expect((await w.api.post(`${A()}/templates/preview`).send({ skillId: 3 })).status).toBe(200);
    expect((await w.api.post(`${A()}/ai-templates/wizard`).send({ kind: "individual", yearsOfExperience: 5, experience: "I build web shops and fix bugs for a living.", wordCount: 100, portfolioLinks: [] })).status).toBe(200);
    expect((await w.api.patch(`${A()}/skills`).send({ skillIds: [999999], enabled: true })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 200)); // the entry, if there were one, is written when the response finishes
    expect((await activity("&limit=100")).items).toHaveLength(before);
  });

  it("never shows a bid, a failed login, or a secret", async () => {
    await w.api.post("/api/v1/auth/login").send({ email: ADMIN_EMAIL, password: "wrong password entirely" });
    await w.pool.query("INSERT INTO audit_log (account_id, action, details) VALUES ($1, 'bid.simulated', '{}')", [w.accountId]);
    const { items } = await activity("&limit=100");
    expect(items.some((i) => i.action.startsWith("bid."))).toBe(false);
    expect(items.some((i) => i.action === "auth.login_failed" || i.action === "auth.login_throttled")).toBe(false);
    expect(JSON.stringify(items)).not.toMatch(/TOKEN-|correct horse|wrong password/);
  });

  it("pages newest first without repeating or skipping an entry", async () => {
    const everything = (await activity("&limit=100")).items;
    expect(everything.length).toBeGreaterThan(6);
    const pages: Item[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 40; i++) {
      const page: Awaited<ReturnType<typeof activity>> = await activity(`&limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      pages.push(...page.items);
      cursor = page.meta.nextCursor;
      if (!cursor) break;
    }
    expect(pages.map((p) => p.id)).toEqual(everything.map((p) => p.id));
    for (let i = 1; i < pages.length; i++) expect(Date.parse(pages[i - 1]!.at)).toBeGreaterThanOrEqual(Date.parse(pages[i]!.at));
  });
});

describe("months and time zones", () => {
  it("shows only the asked-for month, and an empty month is an empty list", async () => {
    const res = await w.api.get(`${A()}/activity?month=2019-03`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.month).toBe("2019-03");
  });

  it("defaults to the current month on the server's clock", async () => {
    const now = new Date(w.clock.ms);
    const month = now.toISOString().slice(0, 7);
    await w.pool.query("INSERT INTO audit_log (account_id, action, details, created_at) VALUES ($1, 'token.expired', '{}', $2)", [w.accountId, `${month}-10T12:00:00Z`]);
    const res = await w.api.get(`${A()}/activity?limit=100`);
    expect(res.body.meta.month).toBe(month);
    expect((res.body.data as Item[]).some((i) => i.at === `${month}-10T12:00:00.000Z` && i.message === "Freelancer token expired" && i.importance === "important")).toBe(true);
  });

  it("puts an entry in the month of the person's own zone", async () => {
    await w.pool.query("INSERT INTO audit_log (account_id, action, details, created_at) VALUES ($1, 'token.replaced', '{}', '2020-06-30T22:30:00Z')", [w.accountId]);
    const utc = await w.api.get(`${A()}/activity?month=2020-06&tz=UTC`);
    const karachi = await w.api.get(`${A()}/activity?month=2020-07&tz=Asia/Karachi`); // 03:30 on 1 July there
    expect((utc.body.data as Item[]).map((i) => i.action)).toContain("token.replaced");
    expect((karachi.body.data as Item[]).map((i) => i.action)).toContain("token.replaced");
    expect(((await w.api.get(`${A()}/activity?month=2020-06&tz=Asia/Karachi`)).body.data as Item[]).map((i) => i.action)).not.toContain("token.replaced");
  });

  it("rejects a bad month, importance, zone or limit", async () => {
    for (const q of ["month=2026-13", "month=nov", "importance=urgent", "tz=Mars/Olympus", "limit=0", "limit=101", "cursor=garbage"]) {
      const res = await w.api.get(`${A()}/activity?${q}`);
      expect(res.status, q).toBe(400);
    }
  });
});

describe("whose activity it is", () => {
  it("never shows another person's account entries, logins or logouts, and they never see mine", async () => {
    const other = await w.addSecondUser();
    await other.agent.post(`/api/v1/accounts/${other.accountId}/templates/preview`).send({ skillId: 3 });
    await other.agent.put(`/api/v1/accounts/${other.accountId}/autobid`).send({ delaySeconds: 99 });
    const theirs = (await activity("&limit=100", other.agent, other.accountId)).items;
    expect(theirs.map((i) => i.message)).toEqual(expect.arrayContaining(["Logged in using password", "Auto bidding settings changed"]));
    const mine = (await activity("&limit=100")).items;
    expect(mine.filter((i) => i.action === "auth.login").length).toBeGreaterThan(0);
    // Their entries are not in mine, and mine are not in theirs.
    const theirIds = new Set(theirs.map((i) => i.id));
    expect(mine.some((i) => theirIds.has(i.id))).toBe(false);
    expect(theirs.some((i) => i.action === "template.created")).toBe(false);
  });

  it("is refused for another person's account and without a login", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.get(`${A()}/activity`)).status).toBe(404);
    expect((await w.anonymous().get(`${A()}/activity`)).status).toBe(401);
  });
});
