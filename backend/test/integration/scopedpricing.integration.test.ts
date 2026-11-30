import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FlnError } from "../../src/infra/freelancer/reader.js";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;
const PRICING = () => `${A()}/pricing`;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;

const PHP = { id: 3, name: "PHP" };
const MYSQL = { id: 9, name: "MySQL" };
const PYTHON = { id: 14, name: "Python" };
const WEB_CATEGORY = { id: 1, name: "Websites, IT & Software", jobs: [{ id: PHP.id, name: "PHP" }, { id: MYSQL.id, name: "MySQL" }] };
const SCRIPTS_CATEGORY = { id: 2, name: "Scripting", jobs: [{ id: PYTHON.id, name: "Python" }] };

/** As Freelancer sends them (verified live 2026-11-27): a list of { id, name }, and a map from category id to its jobs. */
const answer = (categories: { id: number; name: string; jobs: { id: number; name: string }[] }[]) => ({
  status: "success",
  result: { categories: categories.map(({ id, name }) => ({ id, name })), jobs: Object.fromEntries(categories.filter((c) => c.jobs.length).map((c) => [String(c.id), c.jobs])) },
});
const loadCategories = () => (w.fln.categoriesBody = answer([WEB_CATEGORY, SCRIPTS_CATEGORY]));
const refresh = () => w.api.post(`${PRICING()}/categories/refresh`);
const putRules = (rules: unknown[]) => w.api.put(`${PRICING()}/scoped-rules`).send({ rules });
/** One fixed price for a skill (a skill row carries the skill's name), USD and a fixed-price project unless said otherwise. */
const skillPrice = (skill: { id: number; name: string }, min: number, max: number, price: number, over: Record<string, unknown> = {}) => ({ scope: "skill", skillId: skill.id, label: skill.name, projectType: "fixed", currencyCode: "USD", budgetMin: min, budgetMax: max, price, ...over });
const setPrice = (skillSetId: number, min: number, max: number, price: number, over: Record<string, unknown> = {}) => ({ scope: "skill_set", skillSetId, projectType: "fixed", currencyCode: "USD", budgetMin: min, budgetMax: max, price, ...over });
const SETS = () => `${A()}/skill-sets`;
const makeSet = async (name: string, skillIds: number[]) => {
  const res = await w.api.post(SETS()).send({ name, skillIds });
  expect(res.status).toBe(201);
  return res.body.data.id as number;
};
const categoryPrice = (categoryId: number, min: number, max: number, price: number, over: Record<string, unknown> = {}) => ({ scope: "category", categoryId, projectType: "fixed", currencyCode: "USD", budgetMin: min, budgetMax: max, price, ...over });

/** What a bid on a project with only these skills would be priced at, and by which step of the price order. */
async function priced(jobs: { id: number; name: string }[], project: Record<string, unknown> = {}) {
  const m = await w.match({ project: { jobs, ...project } });
  const res = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({});
  expect(res.status).toBe(200);
  const plan = res.body.data.plan;
  expect(plan.ok).toBe(true);
  return { amount: plan.amount as number, source: plan.priceSource as string, m };
}

beforeAll(async () => {
  w = await startWorld({}, 49_000_000);
  // A Python template, so a project with only that skill can be bid on (the world's templates cover PHP and MySQL).
  const t = w.container.services.templates;
  const categories = await t.listCategories(w.accountId);
  for (const [i, content] of ["Hello, I read your project {{project_title}} with care and would like to help.", "I have built many solutions using {{matching_job_skills}} and can start right away.", "Let us discuss the details so I can confirm the price and schedule. Best regards."].entries()) {
    await t.createTemplate(w.accountId, { categoryId: categories[[0, 1, 4][i]!]!.id, skillIds: [PYTHON.id], content });
  }
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(async () => {
  w.fln.categoriesFailure = null;
  w.fln.categoryCalls = 0;
  await w.pool.query("DELETE FROM scoped_price_rules WHERE account_id = $1", [w.accountId]);
  await w.pool.query("DELETE FROM skill_sets WHERE account_id = $1", [w.accountId]);
  await w.pool.query("DELETE FROM price_rules WHERE account_id = $1", [w.accountId]);
  await w.pool.query("DELETE FROM skill_categories");
  // The category call has a small budget of its own (20 a minute); every test starts with it full.
  for (const pattern of ["bp:rl:*", "bp:rate:*"]) {
    const keys = await w.container.redis.keys(pattern);
    if (keys.length) await w.container.redis.del(...keys);
  }
});

describe("the Freelancer category list", () => {
  it("is empty until it is loaded, then lists each category with how many skills it holds", async () => {
    expect((await w.api.get(`${PRICING()}/categories`)).body.data).toEqual({ syncedAt: null, categories: [] });
    loadCategories();
    const res = await refresh();
    expect(res.status).toBe(200);
    // By name: "Scripting" before "Websites, IT & Software".
    expect(res.body.data).toMatchObject({ syncedAt: expect.any(String), unreadable: 0, categories: [{ id: 2, name: "Scripting", skillCount: 1 }, { id: 1, name: "Websites, IT & Software", skillCount: 2 }] });
    expect(w.fln.categoryCalls).toBe(1);
    expect((await w.api.get(`${PRICING()}/categories`)).body.data.categories).toHaveLength(2);
    expect(w.fln.categoryCalls).toBe(1); // reading the list never calls Freelancer
  });

  it("is replaced, not added to, on a second load, and a second load at once does not break it", async () => {
    loadCategories();
    await refresh();
    w.fln.categoriesBody = answer([{ id: 5, name: "Only one", jobs: [{ id: 30, name: "X" }] }]);
    const both = await Promise.all([refresh(), refresh()]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await w.api.get(`${PRICING()}/categories`)).body.data.categories).toEqual([{ id: 5, name: "Only one", skillCount: 1 }]);
    expect(Number((await one<{ n: string }>("SELECT count(*) n FROM skill_categories")).n)).toBe(1);
  });

  it("keeps the old list when Freelancer fails or sends no skills", async () => {
    loadCategories();
    await refresh();
    w.fln.categoriesFailure = new FlnError("HTTP 500", { status: 500, retryable: true });
    expect((await refresh()).status).toBe(502);
    w.fln.categoriesFailure = null;
    w.fln.categoriesBody = answer([{ id: 7, name: "No skills", jobs: [] }]);
    expect((await refresh()).status).toBe(502);
    expect((await w.api.get(`${PRICING()}/categories`)).body.data.categories).toHaveLength(2);
  });

  it("is the same list for every account, and loading it needs a session", async () => {
    loadCategories();
    await refresh();
    const other = await w.addSecondUser();
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/pricing/categories`)).body.data.categories).toHaveLength(2);
    expect((await other.agent.get(`${PRICING()}/categories`)).status).toBe(404); // not their account
    expect((await w.anonymous().post(`${PRICING()}/categories/refresh`)).status).toBe(401);
  });
});

describe("saving fixed prices for skills and categories", () => {
  beforeEach(async () => {
    loadCategories();
    await refresh();
  });

  it("starts empty, saves skill and category prices, and takes a category's name from the loaded list", async () => {
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toEqual([]);
    const res = await putRules([skillPrice(PYTHON, 250, 750, 700), categoryPrice(1, 250, 750, 600), categoryPrice(1, 0, 100, 90, { currencyCode: "EUR" })]);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { scope: "category", skillId: null, skillSetId: null, categoryId: 1, label: "Websites, IT & Software", projectType: "fixed", currencyCode: "EUR", budgetMin: 0, budgetMax: 100, price: 90 },
      { scope: "category", skillId: null, skillSetId: null, categoryId: 1, label: "Websites, IT & Software", projectType: "fixed", currencyCode: "USD", budgetMin: 250, budgetMax: 750, price: 600 },
      { scope: "skill", skillId: 14, skillSetId: null, categoryId: null, label: "Python", projectType: "fixed", currencyCode: "USD", budgetMin: 250, budgetMax: 750, price: 700 },
    ]);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toHaveLength(3);
    expect(await one("SELECT details FROM audit_log WHERE account_id = $1 AND action = 'scoped_price_rules.replaced' ORDER BY id DESC LIMIT 1", [w.accountId])).toMatchObject({ details: { count: 3, skills: 1, categories: 1, targets: 2 } });
  });

  it("gives every row of one skill the name sent with its first row, and keeps prices of other project types and currencies side by side", async () => {
    const res = await putRules([skillPrice(PHP, 250, 750, 500), { ...skillPrice(PHP, 250, 750, 40), label: "" , projectType: "hourly" }, skillPrice(PHP, 250, 750, 450, { currencyCode: "INR" })]);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { label: string }) => r.label)).toEqual(["PHP", "PHP", "PHP"]);
  });

  it("replaces the whole list, so a price left out is removed", async () => {
    await putRules([skillPrice(PHP, 250, 750, 500), skillPrice(PYTHON, 250, 750, 600)]);
    await putRules([skillPrice(PHP, 250, 750, 510)]);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toEqual([{ scope: "skill", skillId: 3, skillSetId: null, categoryId: null, label: "PHP", projectType: "fixed", currencyCode: "USD", budgetMin: 250, budgetMax: 750, price: 510 }]);
    expect((await putRules([])).body.data).toEqual([]);
  });

  it.each([
    ["the same range twice for one skill, type and currency", () => [skillPrice(PHP, 250, 750, 500), skillPrice(PHP, 250, 750, 510)]],
    ["the same range twice for one category", () => [categoryPrice(1, 250, 750, 500), categoryPrice(1, 250, 750, 510)]],
    ["a maximum below the minimum", () => [skillPrice(PHP, 750, 250, 500)]],
    ["a price of 0", () => [skillPrice(PHP, 250, 750, 0)]],
    ["a negative minimum", () => [skillPrice(PHP, -1, 750, 500)]],
    ["a currency that is not three letters", () => [skillPrice(PHP, 250, 750, 500, { currencyCode: "EURO" })]],
    ["a project type that is not fixed or hourly", () => [skillPrice(PHP, 250, 750, 500, { projectType: "contest" })]],
    ["a skill row that names a category too", () => [{ ...skillPrice(PHP, 250, 750, 500), categoryId: 1 }]],
    ["a skill row with no skill", () => [{ scope: "skill", projectType: "fixed", currencyCode: "USD", budgetMin: 1, budgetMax: 2, price: 1 }]],
    ["a category row with no category", () => [{ scope: "category", projectType: "fixed", currencyCode: "USD", budgetMin: 1, budgetMax: 2, price: 1 }]],
    ["a category that is not in the loaded list", () => [categoryPrice(999, 250, 750, 500)]],
    ["a price with more than two decimals", () => [skillPrice(PHP, 250, 750, 500.123)]],
  ])("refuses %s and changes nothing", async (_name, rules) => {
    await putRules([skillPrice(PYTHON, 250, 750, 620)]);
    const res = await putRules(rules());
    expect(res.status).toBe(400);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toEqual([{ scope: "skill", skillId: 14, skillSetId: null, categoryId: null, label: "Python", projectType: "fixed", currencyCode: "USD", budgetMin: 250, budgetMax: 750, price: 620 }]);
  });

  it("the same range may be priced for different skills, and for one skill in different currencies", async () => {
    expect((await putRules([skillPrice(PHP, 250, 750, 500), skillPrice(MYSQL, 250, 750, 510), skillPrice(PHP, 250, 750, 480, { currencyCode: "EUR" })])).status).toBe(200);
  });

  it("belongs to the account: another person gets 404, and their prices are their own", async () => {
    await putRules([skillPrice(PHP, 250, 750, 500)]);
    const other = await w.addSecondUser();
    expect((await other.agent.get(`${PRICING()}/scoped-rules`)).status).toBe(404);
    expect((await other.agent.put(`${PRICING()}/scoped-rules`).send({ rules: [] })).status).toBe(404);
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/pricing/scoped-rules`)).body.data).toEqual([]);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toHaveLength(1);
  });

  it("the old percentage fields are no longer accepted", async () => {
    expect((await putRules([{ scope: "skill", skillId: 3, label: "PHP", lowerPct: 90, higherPct: 110 }])).status).toBe(400);
  });
});

describe("a bid is priced by the skill's price, then its category's, then the account-wide fixed price, then the formula", () => {
  // The world prices a 250 to 750 USD project at exactly 500 by the formula (100 percent), and Freelancer allows 250 to 750.
  beforeEach(async () => {
    loadCategories();
    await refresh();
  });

  it("uses the formula when nothing is set", async () => {
    expect(await priced([PHP])).toMatchObject({ amount: 500, source: "formula" });
  });

  it("uses the skill's price for its range", async () => {
    await putRules([skillPrice(PHP, 250, 750, 700)]);
    expect(await priced([PHP])).toMatchObject({ amount: 700, source: "skill_rule" });
    expect(await priced([MYSQL])).toMatchObject({ amount: 500, source: "formula" }); // another skill of the same category: nothing set for it
  });

  it("uses the category's price for any skill of that category when the skill has none", async () => {
    await putRules([categoryPrice(WEB_CATEGORY.id, 250, 750, 620)]);
    expect(await priced([MYSQL])).toMatchObject({ amount: 620, source: "category_rule" });
    expect(await priced([PHP])).toMatchObject({ amount: 620, source: "category_rule" });
    expect(await priced([PYTHON])).toMatchObject({ amount: 500, source: "formula" }); // a skill of another category
  });

  it("lets the skill's price beat the category's", async () => {
    await putRules([categoryPrice(WEB_CATEGORY.id, 250, 750, 620), skillPrice(PHP, 250, 750, 700)]);
    expect(await priced([PHP])).toMatchObject({ amount: 700, source: "skill_rule" });
    expect(await priced([MYSQL])).toMatchObject({ amount: 620, source: "category_rule" });
  });

  it("lets a skill or category price beat the account-wide fixed price, which applies only when neither matches", async () => {
    await w.api.put(`${PRICING()}/price-rules`).send({ rules: [{ projectType: "fixed", budgetMinUsd: 250, budgetMaxUsd: 750, priceUsd: 400 }] });
    await putRules([skillPrice(PHP, 250, 750, 700)]);
    expect(await priced([PHP])).toMatchObject({ amount: 700, source: "skill_rule" });
    expect(await priced([MYSQL])).toMatchObject({ amount: 400, source: "fixed_rule" }); // no skill or category price for MySQL
    await putRules([skillPrice(PHP, 1000, 2000, 900)]); // the skill's range does not contain this project: the account-wide price
    expect(await priced([PHP])).toMatchObject({ amount: 400, source: "fixed_rule" });
  });

  it("falls from a skill price to its category's price when the skill's range does not contain the budget", async () => {
    await putRules([skillPrice(PHP, 1000, 2000, 900), categoryPrice(WEB_CATEGORY.id, 250, 750, 620)]);
    expect(await priced([PHP])).toMatchObject({ amount: 620, source: "category_rule" });
  });

  it("a price for another project type does not apply to a fixed-price project", async () => {
    await putRules([skillPrice(PHP, 250, 750, 700, { projectType: "hourly" })]);
    expect(await priced([PHP])).toMatchObject({ amount: 500, source: "formula" });
  });

  it("a price in the project's own currency is used as written, and one in another currency does not apply", async () => {
    const euro = { currency: { code: "EUR", exchange_rate: 1.1 } };
    await putRules([skillPrice(PHP, 250, 750, 650, { currencyCode: "EUR" }), skillPrice(PHP, 250, 750, 777, { currencyCode: "GBP" })]);
    expect(await priced([PHP], euro)).toMatchObject({ amount: 650, source: "skill_rule" });
    expect(await priced([MYSQL], euro)).toMatchObject({ source: "formula" });
  });

  it("a USD price also matches a project in another currency by converting its budget", async () => {
    await putRules([skillPrice(PHP, 275, 825, 600)]); // a 250 to 750 EUR project at 1.1 is 275 to 825 USD
    const r = await priced([PHP], { currency: { code: "EUR", exchange_rate: 1.1 } });
    expect(r.source).toBe("skill_rule");
    expect(r.amount).toBeCloseTo(600 / 1.1, 1); // 600 USD back in euros
  });

  it("ignores a category price while no categories are loaded, and applies it again once they are", async () => {
    await putRules([categoryPrice(WEB_CATEGORY.id, 250, 750, 620)]);
    await w.pool.query("DELETE FROM skill_categories");
    expect(await priced([MYSQL])).toMatchObject({ amount: 500, source: "formula" });
    await refresh();
    expect(await priced([MYSQL])).toMatchObject({ amount: 620, source: "category_rule" });
  });

  it("a manual bid with a skill link is priced by that skill's price, and the bid is placed at it", async () => {
    await putRules([skillPrice(PHP, 250, 750, 700), skillPrice(MYSQL, 250, 750, 300)]);
    const m = await w.match({ project: { jobs: [PHP, MYSQL] } });
    const asPhp = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({ skillId: PHP.id });
    expect(asPhp.body.data.plan).toMatchObject({ amount: 700, priceSource: "skill_rule", skill: { id: PHP.id } });
    const asMysql = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({ skillId: MYSQL.id });
    expect(asMysql.body.data.plan).toMatchObject({ amount: 300, priceSource: "skill_rule", skill: { id: MYSQL.id } });
    const placed = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({ skillId: PHP.id });
    expect(placed.status).toBe(201);
    expect(Number(placed.body.data.bid.amount)).toBe(700);
  });

  it("the feed's suggested price follows the same order", async () => {
    await putRules([skillPrice(PHP, 250, 750, 700)]);
    const m = await w.match({ project: { jobs: [PHP] } });
    const item = ((await w.api.get(`${A()}/projects`)).body.data as { freelancerProjectId: number; suggested: { amount: number } | null }[]).find((e) => e.freelancerProjectId === m.freelancerId);
    expect(item?.suggested?.amount).toBe(700);
  });
});

describe("skill set prices: one price list for every skill in a set", () => {
  it("prices every skill in the set, and a skill added to the set later, with no per-skill price", async () => {
    const web = await makeSet("Web", [PHP.id, MYSQL.id]);
    expect((await putRules([setPrice(web, 250, 750, 640)])).status).toBe(200);
    expect(await priced([PHP])).toMatchObject({ amount: 640, source: "skill_set_rule" });
    expect(await priced([MYSQL])).toMatchObject({ amount: 640, source: "skill_set_rule" });
    expect(await priced([PYTHON])).toMatchObject({ amount: 500, source: "formula" }); // not in the set yet
    expect((await w.api.put(`${SETS()}/${web}`).send({ name: "Web", skillIds: [PHP.id, MYSQL.id, PYTHON.id] })).status).toBe(200);
    expect(await priced([PYTHON])).toMatchObject({ amount: 640, source: "skill_set_rule" });
    expect((await w.api.put(`${SETS()}/${web}`).send({ name: "Web", skillIds: [PHP.id] })).status).toBe(200);
    expect(await priced([MYSQL])).toMatchObject({ amount: 500, source: "formula" }); // taken out of the set
  });

  it("a price on the skill itself beats the set's, and the set's beats the category's and the account-wide price", async () => {
    loadCategories();
    await refresh();
    await w.api.put(`${PRICING()}/price-rules`).send({ rules: [{ projectType: "fixed", budgetMinUsd: 250, budgetMaxUsd: 750, priceUsd: 450 }] });
    const web = await makeSet("Web", [PHP.id, MYSQL.id]);
    await putRules([setPrice(web, 250, 750, 640), categoryPrice(WEB_CATEGORY.id, 250, 750, 620), skillPrice(PHP, 250, 750, 700)]);
    expect(await priced([PHP])).toMatchObject({ amount: 700, source: "skill_rule" });
    expect(await priced([MYSQL])).toMatchObject({ amount: 640, source: "skill_set_rule" });
    await putRules([categoryPrice(WEB_CATEGORY.id, 250, 750, 620)]);
    expect(await priced([MYSQL])).toMatchObject({ amount: 620, source: "category_rule" });
  });

  it("a skill in two sets is priced by the tighter range of the two, and a tie goes to the set made first", async () => {
    const wide = await makeSet("Wide", [PHP.id]);
    const narrow = await makeSet("Narrow", [PHP.id]);
    await putRules([setPrice(wide, 0, 5000, 400), setPrice(narrow, 200, 800, 650)]);
    expect(await priced([PHP])).toMatchObject({ amount: 650, source: "skill_set_rule" });
    await putRules([setPrice(wide, 250, 750, 410), setPrice(narrow, 250, 750, 420)]);
    expect(await priced([PHP])).toMatchObject({ amount: 410, source: "skill_set_rule" });
  });

  it("lists a set's prices under the set's current name, and drops them when the set is deleted", async () => {
    const web = await makeSet("Web", [PHP.id]);
    await putRules([setPrice(web, 250, 750, 640)]);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toEqual([expect.objectContaining({ scope: "skill_set", skillSetId: web, skillId: null, categoryId: null, label: "Web", price: 640 })]);
    await w.api.put(`${SETS()}/${web}`).send({ name: "Websites", skillIds: [PHP.id] });
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data[0]).toMatchObject({ label: "Websites" });
    expect((await w.api.delete(`${SETS()}/${web}`)).status).toBe(200);
    expect((await w.api.get(`${PRICING()}/scoped-rules`)).body.data).toEqual([]);
    expect(await priced([PHP])).toMatchObject({ amount: 500, source: "formula" }); // a deleted set prices nothing
  });

  it("refuses a set that is not this account's, a deleted one, a duplicate range, and a rule that names more than one target", async () => {
    const other = await w.addSecondUser();
    const theirs = (await other.agent.post(`/api/v1/accounts/${other.accountId}/skill-sets`).send({ name: "Theirs", skillIds: [PHP.id] })).body.data.id as number;
    const refused = await putRules([setPrice(theirs, 250, 750, 640)]);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("not one of this account");
    const mine = await makeSet("Mine", [PHP.id]);
    expect((await putRules([setPrice(mine, 250, 750, 640), setPrice(mine, 250, 750, 650)])).status).toBe(400);
    expect((await putRules([{ ...setPrice(mine, 250, 750, 640), skillId: PHP.id }])).status).toBe(400);
    await w.api.delete(`${SETS()}/${mine}`);
    expect((await putRules([setPrice(mine, 250, 750, 640)])).status).toBe(400);
  });

  it("a bid placed by a skill set's price records where the price came from", async () => {
    const web = await makeSet("Web", [PHP.id]);
    await putRules([setPrice(web, 250, 750, 640)]);
    const m = await w.match({ project: { jobs: [PHP] } });
    const placed = await w.api.post(`${A()}/projects/${m.projectId}/bids`).send({});
    expect(placed.status).toBe(201);
    expect(Number(placed.body.data.bid.amount)).toBe(640);
    expect((await one<{ price_source: string }>("SELECT price_source FROM bids WHERE freelancer_project_id = $1 AND account_id = $2", [m.freelancerId, w.accountId])).price_source).toBe("skill_set_rule");
  });
});
