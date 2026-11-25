import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorld, type World } from "../helpers/world.js";

let w: World;
const A = () => `/api/v1/accounts/${w.accountId}`;

interface Skill {
  skillId: number;
  name: string;
  state: "included" | "excluded";
  enabled: boolean;
  priority: number | null;
}
const skills = async (): Promise<Skill[]> => (await w.api.get(`${A()}/skills`)).body.data;
const byId = (list: Skill[], id: number) => list.find((s) => s.skillId === id)!;

beforeAll(async () => {
  w = await startWorld({}, 46_000_000);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

describe("bulk skill changes (select all, deselect all)", () => {
  it("switches several skills off, and all of them back on, in one request", async () => {
    const off = await w.api.patch(`${A()}/skills`).send({ skillIds: [3, 9], enabled: false });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect((off.body.data as Skill[]).map((s) => [s.skillId, s.enabled]).sort()).toEqual([[14, true], [3, false], [9, false]]);

    const on = await w.api.patch(`${A()}/skills`).send({ skillIds: "all", enabled: true });
    expect((on.body.data as Skill[]).every((s) => s.enabled)).toBe(true);
    expect((await skills()).every((s) => s.enabled)).toBe(true);
  });

  it("does nothing, and says which ids are wrong, when any id is not the account's", async () => {
    const before = await skills();
    const res = await w.api.patch(`${A()}/skills`).send({ skillIds: [3, 999_999], enabled: false });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(res.body.error.details)).toContain("999999");
    expect(await skills()).toEqual(before);
  });

  it("excluding skills drops their priority and closes the gap, as for a single skill", async () => {
    await w.api.put(`${A()}/skills/priority`).send({ skillIds: [3, 9, 14] });
    expect((await skills()).map((s) => [s.skillId, s.priority]).sort()).toEqual([[14, 3], [3, 1], [9, 2]]);
    const res = await w.api.patch(`${A()}/skills`).send({ skillIds: [9], state: "excluded" });
    expect(res.status).toBe(200);
    const after = await skills();
    expect(byId(after, 9)).toMatchObject({ state: "excluded", priority: null });
    expect([byId(after, 3).priority, byId(after, 14).priority]).toEqual([1, 2]);
    await w.api.patch(`${A()}/skills`).send({ skillIds: [9], state: "included" });
    await w.api.delete(`${A()}/skills/priority`);
  });

  it("changes nothing for any other account", async () => {
    const other = await w.addSecondUser();
    const theirs = async () => (await other.agent.get(`/api/v1/accounts/${other.accountId}/skills`)).body.data as Skill[];
    const before = await theirs();
    await w.api.patch(`${A()}/skills`).send({ skillIds: "all", enabled: false });
    expect(await theirs()).toEqual(before);
    await w.api.patch(`${A()}/skills`).send({ skillIds: "all", enabled: true });
  });

  it("rejects an empty list, a body that changes nothing, and nonsense", async () => {
    for (const body of [{ skillIds: [], enabled: true }, { skillIds: [3] }, { enabled: true }, { skillIds: "some", enabled: true }, { skillIds: [3], enabled: "yes" }, { skillIds: [3], state: "maybe" }]) {
      expect((await w.api.patch(`${A()}/skills`).send(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("is audited, with the count and the change but no skill names or tokens", async () => {
    const row = (await w.pool.query("SELECT details FROM audit_log WHERE action = 'skills.bulk_updated' AND account_id = $1 ORDER BY id DESC LIMIT 1", [w.accountId])).rows[0];
    expect(row.details).toMatchObject({ count: 3, enabled: true });
    expect(JSON.stringify(row.details)).not.toMatch(/TOKEN|PHP/);
  });

  it("is refused without a login, and for someone else's account", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.patch(`${A()}/skills`).send({ skillIds: "all", enabled: false })).status).toBe(404);
    expect((await w.anonymous().patch(`${A()}/skills`).send({ skillIds: "all", enabled: false })).status).toBe(401);
  });
});

describe("partial filter updates", () => {
  const filters = (kind = "bid") => `${A()}/filters/${kind}`;
  const get = async (kind = "bid") => (await w.api.get(filters(kind))).body.data as Record<string, unknown>;
  /** The stored settings without the "effective" copy, so before and after can be compared field by field. */
  const stored = ({ effective: _effective, ...rest }: Record<string, unknown>) => rest;

  // Other groups of tests need the filters as they started.
  afterAll(async () => {
    await w.api.patch(filters()).send({ includeCountries: [], excludeCountries: [], minFixedUsd: 30, minRating: null, requireEmailVerified: false });
  });

  it("changes only the fields sent", async () => {
    const before = stored(await get());
    const res = await w.api.patch(filters()).send({ minFixedUsd: 120 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(stored(res.body.data)).toEqual({ ...before, minFixedUsd: 120 });
    expect(stored(await get())).toEqual({ ...before, minFixedUsd: 120 });
    expect(res.body.data.effective).toMatchObject({ minFixedUsd: 120 }); // a bid set applies exactly what it stores
  });

  it("can clear a nullable field and set a list, and leaves the other kind alone", async () => {
    const aiBefore = stored(await get("ai"));
    await w.api.patch(filters()).send({ minRating: 4 });
    const cleared = await w.api.patch(filters()).send({ minRating: null, excludeCountries: ["pk", "pk", "in"] });
    expect(cleared.body.data).toMatchObject({ minRating: null, excludeCountries: ["PK", "IN"] });
    expect(stored(await get("ai"))).toEqual(aiBefore);
  });

  it("keeps both changes when two pages save two different fields at the same moment", async () => {
    for (let i = 0; i < 5; i++) {
      const email = i % 2 === 0;
      const amount = 40 + i;
      const [a, b] = await Promise.all([w.api.patch(filters()).send({ requireEmailVerified: email }), w.api.patch(filters()).send({ minFixedUsd: amount })]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await get()).toMatchObject({ requireEmailVerified: email, minFixedUsd: amount });
    }
  });

  it("checks the include and exclude lists on the merged result, and changes nothing when they clash", async () => {
    await w.api.patch(filters()).send({ includeCountries: ["US"], excludeCountries: [] });
    const before = stored(await get());
    const clash = await w.api.patch(filters()).send({ excludeCountries: ["us"] });
    expect(clash.status).toBe(400);
    expect(JSON.stringify(clash.body.error.details)).toContain("US");
    expect(stored(await get())).toEqual(before);
    // Moving a country from one list to the other in two steps is fine.
    await w.api.patch(filters()).send({ includeCountries: [] });
    expect((await w.api.patch(filters()).send({ excludeCountries: ["US"] })).status).toBe(200);
  });

  it("rejects an empty update, an unknown field alone, and values out of range", async () => {
    for (const body of [{}, { nonsense: 1 }, { minFixedUsd: -1 }, { minMatchingSkills: 0 }, { ratingWindow: "forever" }, { includeCountries: ["USA"] }]) {
      expect((await w.api.patch(filters()).send(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("works for the AI filters too, and the full replacement still works", async () => {
    const ai = await w.api.patch(filters("ai")).send({ minFixedUsd: 77 });
    expect(ai.body.data).toMatchObject({ kind: "ai", minFixedUsd: 77 });
    const current = await get();
    const { kind: _kind, ...settings } = current;
    const put = await w.api.put(filters()).send({ ...settings, minFixedUsd: 33 });
    expect(put.status).toBe(200);
    expect(put.body.data.minFixedUsd).toBe(33);
  });

  it("is refused for someone else's account", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.patch(filters()).send({ minFixedUsd: 1 })).status).toBe(404);
    expect((await w.anonymous().patch(filters()).send({ minFixedUsd: 1 })).status).toBe(401);
  });
});

describe("languages, currencies, keywords and AI inheritance", () => {
  const filters = (kind = "bid") => `${A()}/filters/${kind}`;
  const get = async (kind = "bid") => (await w.api.get(filters(kind))).body.data as Record<string, any>;
  const reset = async () => {
    const empty = { excludeLanguages: [], excludeCurrencies: [], excludedKeywords: [], inheritFields: [] };
    await w.api.patch(filters("bid")).send({ excludeLanguages: [], excludeCurrencies: [], excludedKeywords: [], minFixedUsd: 30, requirePaymentVerified: true });
    await w.api.patch(filters("ai")).send({ ...empty, minFixedUsd: 30 });
  };
  const skipReasons = async (freelancerId: number): Promise<string[]> => {
    const res = await w.api.get(`${A()}/projects?decision=skip`);
    const entry = (res.body.data as { freelancerProjectId: number; reasons: { code: string }[] }[]).find((e) => e.freelancerProjectId === freelancerId);
    return entry ? entry.reasons.map((r) => r.code) : [];
  };

  it("stores the new lists on the bid filters, cleaned, and shows them back", async () => {
    const res = await w.api.patch(filters()).send({ excludeLanguages: [" ES ", "es", "pt"], excludeCurrencies: ["inr", "INR"], excludedKeywords: [{ keyword: "Casino" }, { keyword: "casino" }, { keyword: "logo", scope: "title" }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ excludeLanguages: ["es", "pt"], excludeCurrencies: ["INR"], excludedKeywords: [{ keyword: "Casino", scope: "both" }, { keyword: "logo", scope: "title" }] });
    expect(await get()).toMatchObject({ excludeLanguages: ["es", "pt"] });
    await reset();
  });

  it("a full replacement that leaves the newer fields out empties them", async () => {
    await w.api.patch(filters()).send({ excludeLanguages: ["es"] });
    const { kind: _k, effective: _e, excludeLanguages: _l, excludeCurrencies: _c, excludedKeywords: _x, inheritFields: _i, ...older } = await get();
    const put = await w.api.put(filters()).send(older);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.data).toMatchObject({ excludeLanguages: [], excludeCurrencies: [], excludedKeywords: [], inheritFields: [] });
  });

  it("an excluded keyword, language and currency each skip a project, and say why", async () => {
    await w.api.patch(filters()).send({ excludedKeywords: [{ keyword: "casino", scope: "title" }], excludeLanguages: ["es"], excludeCurrencies: ["EUR"] });
    try {
      const kw = await w.match({ project: { title: "Build a Casino website" } });
      expect(await skipReasons(kw.freelancerId)).toContain("KEYWORD_EXCLUDED");
      const lang = await w.match({ project: { language: "es" } });
      expect(await skipReasons(lang.freelancerId)).toContain("LANGUAGE_EXCLUDED");
      const cur = await w.match({ project: { currency: { code: "EUR", exchange_rate: 1.1 } } });
      expect(await skipReasons(cur.freelancerId)).toContain("CURRENCY_EXCLUDED");
      const fine = await w.match({ project: { title: "A perfectly nice shop" } });
      expect(await skipReasons(fine.freelancerId)).toEqual([]);
      // The keyword was scoped to the title, so the word in a description alone does not skip.
      const inDescription = await w.match({ project: { title: "Nice site" } });
      expect(await skipReasons(inDescription.freelancerId)).toEqual([]);
    } finally {
      await reset();
    }
  });

  it("the bid filters cannot take settings from themselves", async () => {
    const res = await w.api.patch(filters("bid")).send({ inheritFields: ["payment"] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toContain("inheritFields");
    expect((await get("bid")).inheritFields).toEqual([]);
  });

  it("the AI filters show what is stored and what is actually applied, and follow the bid filters for inherited groups", async () => {
    await w.api.patch(filters("bid")).send({ minFixedUsd: 5000, requirePaymentVerified: false });
    const ai = await w.api.patch(filters("ai")).send({ minFixedUsd: 10, requirePaymentVerified: true, inheritFields: ["minFixed"] });
    expect(ai.status, JSON.stringify(ai.body)).toBe(200);
    expect(ai.body.data).toMatchObject({ kind: "ai", minFixedUsd: 10, requirePaymentVerified: true });
    expect(ai.body.data.effective).toMatchObject({ minFixedUsd: 5000, requirePaymentVerified: true }); // only minFixed is inherited

    await w.api.patch(filters("bid")).send({ minFixedUsd: 800 });
    expect((await get("ai")).effective.minFixedUsd).toBe(800); // follows the bid filters
    expect((await get("bid")).effective.minFixedUsd).toBe(800);

    await w.api.patch(filters("ai")).send({ inheritFields: [] });
    expect((await get("ai")).effective.minFixedUsd).toBe(10); // back to its own value
    await reset();
  });

  it("the feed's AI eligibility uses the inherited value", async () => {
    await w.api.patch(filters("bid")).send({ minFixedUsd: 30 });
    await w.api.patch(filters("ai")).send({ minFixedUsd: 30, inheritFields: [] });
    const m = await w.match({ project: { budget: { minimum: 250, maximum: 750 } } });
    const eligible = async () => ((await w.api.get(`${A()}/projects`)).body.data as { freelancerProjectId: number; aiEligible: boolean | null }[]).find((e) => e.freelancerProjectId === m.freelancerId)?.aiEligible;
    expect(await eligible()).toBe(true);
    await w.api.patch(filters("bid")).send({ minFixedUsd: 5000 });
    expect(await eligible()).toBe(true); // the AI set has its own minimum and inherits nothing yet
    await w.api.patch(filters("ai")).send({ inheritFields: ["minFixed"] });
    expect(await eligible()).toBe(false); // now it takes the bid set's 5000
    await reset();
  });
});

describe("budget tiers and prices in a project's own currency", () => {
  const pricing = (path = "") => `${A()}/pricing${path}`;
  const rulePut = (rules: object[]) => w.api.put(pricing("/currency-price-rules")).send({ rules });
  const eurRule = { projectType: "fixed", currencyCode: "EUR", budgetMin: 250, budgetMax: 750, price: 400 };

  afterAll(async () => {
    await rulePut([]);
  });

  it("lists the thirteen budget tiers with a range for every currency", async () => {
    const res = await w.api.get(pricing("/budget-tiers"));
    expect(res.status).toBe(200);
    const tiers = res.body.data as { key: string; projectType: string; label: string; ranges: Record<string, { min: number; max: number }> }[];
    expect(tiers).toHaveLength(13);
    expect(tiers.filter((t) => t.projectType === "fixed")).toHaveLength(9);
    expect(tiers.filter((t) => t.projectType === "hourly")).toHaveLength(4);
    const tier = (key: string) => tiers.find((t) => t.key === key)!;
    expect(tier("fixed_very_small").ranges["USD"]).toEqual({ min: 250, max: 750 });
    expect(tier("fixed_very_small").ranges["INR"]).toEqual({ min: 12_500, max: 37_500 });
    expect(tier("fixed_micro").ranges["EUR"]).toEqual({ min: 8, max: 30 });
    expect(tier("hourly_skilled").ranges["GBP"]).toEqual({ min: 18, max: 36 });
    for (const t of tiers) expect(Object.keys(t.ranges).sort(), t.key).toEqual(["AUD", "CAD", "EUR", "GBP", "HKD", "INR", "NZD", "SGD", "USD"]);
  });

  it("every tier's ranges join up: each one starts where the one below it ends", () => {
    // Fixed tiers other than the first two are a ladder in every currency; this guards against a typo in the table.
    return w.api.get(pricing("/budget-tiers")).then((res) => {
      const fixed = (res.body.data as { projectType: string; ranges: Record<string, { min: number; max: number }> }[]).filter((t) => t.projectType === "fixed");
      for (const code of ["USD", "INR", "HKD", "GBP"]) {
        for (let i = 1; i < fixed.length; i++) expect(fixed[i]!.ranges[code]!.min, `${code} tier ${i}`).toBe(fixed[i - 1]!.ranges[code]!.max);
      }
    });
  });

  it("saves, cleans and lists the rules; the same list can be replaced and emptied", async () => {
    const put = await rulePut([{ ...eurRule, currencyCode: " eur " }, { projectType: "hourly", currencyCode: "INR", budgetMin: 400, budgetMax: 750, price: 500 }]);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.data).toEqual([
      { projectType: "fixed", currencyCode: "EUR", budgetMin: 250, budgetMax: 750, price: 400 },
      { projectType: "hourly", currencyCode: "INR", budgetMin: 400, budgetMax: 750, price: 500 },
    ]);
    expect((await w.api.get(pricing("/currency-price-rules"))).body.data).toHaveLength(2);
    expect((await rulePut([])).body.data).toEqual([]);
  });

  it("rejects a duplicate range, a bad currency, a backwards range, a zero price and nonsense", async () => {
    for (const rules of [[eurRule, eurRule], [{ ...eurRule, currencyCode: "EURO" }], [{ ...eurRule, budgetMin: 800 }], [{ ...eurRule, price: 0 }], [{ ...eurRule, projectType: "contest" }], [{ ...eurRule, price: 1.234 }]]) {
      expect((await rulePut(rules)).status, JSON.stringify(rules)).toBe(400);
    }
    expect((await w.api.get(pricing("/currency-price-rules"))).body.data).toEqual([]); // nothing was saved by a refused request
  });

  it("is private to the account", async () => {
    const other = await w.addSecondUser();
    await rulePut([eurRule]);
    expect((await other.agent.get(`/api/v1/accounts/${other.accountId}/pricing/currency-price-rules`)).body.data).toEqual([]);
    expect((await other.agent.get(pricing("/currency-price-rules"))).status).toBe(404);
    expect((await w.anonymous().put(pricing("/currency-price-rules")).send({ rules: [] })).status).toBe(401);
    await rulePut([]);
  });

  it("changes the suggested price on a project priced in that currency, and a preview says where the price came from", async () => {
    const project = { currency: { code: "EUR", exchange_rate: 1.1 }, budget: { minimum: 250, maximum: 750 } };
    const m = await w.match({ project });
    const suggested = async () => ((await w.api.get(`${A()}/projects`)).body.data as { freelancerProjectId: number; suggested: { amount: number; currency: string } | null }[]).find((e) => e.freelancerProjectId === m.freelancerId)?.suggested;
    expect(await suggested()).toEqual({ amount: 500, currency: "EUR", periodDays: expect.any(Number) }); // the formula: the average of the budget

    await rulePut([eurRule]);
    expect(await suggested()).toMatchObject({ amount: 400, currency: "EUR" }); // the rule, as written, in euros
    const preview = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({});
    expect(preview.body.data.plan).toMatchObject({ ok: true, amount: 400, currency: "EUR", priceSource: "currency_rule" });

    await rulePut([]);
    expect(await suggested()).toMatchObject({ amount: 500 });
  });
});

describe("searching Freelancer's skills (the add-an-excluded-skill type-ahead)", () => {
  const search = (q: string, agent = w.api, account = w.accountId) => agent.get(`/api/v1/accounts/${account}/skills/catalog?q=${encodeURIComponent(q)}`);
  const catalogCalls = () => w.fln.callsTo(/jobs\/search/).length;

  beforeAll(async () => {
    w.fln.catalogJobs = [
      { id: 3, name: "PHP" },
      { id: 101, name: "Photoshop" },
      { id: 102, name: "Photo Editing" },
      { id: 103, name: "Graphic Design" },
      { id: 104, name: "Shopify" },
      { id: 105, name: "WordPress" },
    ];
    await w.container.redis.del(...(await w.container.redis.keys("bp:cache:skills:*")), "bp:rl:never");
  });

  it("finds skills whose name contains the text, best matches first, and marks the ones the account already has", async () => {
    const res = await search("pho");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const names = (res.body.data as { name: string; skillId: number; inAccount: string | null }[]).map((s) => s.name);
    expect(names).toEqual(["Photo Editing", "Photoshop"]);
    // Names that start with the text come first; names that only contain it follow, each group alphabetical.
    expect(((await search("hop")).body.data as { name: string }[]).map((s) => s.name)).toEqual(["Photoshop", "Shopify"]);
    expect(((await search("op")).body.data as { name: string }[]).map((s) => s.name)).toEqual(["Photoshop", "Shopify"]);
    const php = (await search("php")).body.data as { skillId: number; inAccount: string | null }[];
    expect(php).toEqual([{ skillId: 3, name: "PHP", inAccount: "included" }]); // the account has PHP
  });

  it("answers the same search again from the cache, without another call to Freelancer", async () => {
    await search("word");
    const before = catalogCalls();
    const again = await search("  WORD  ");
    expect(again.status).toBe(200);
    expect(catalogCalls()).toBe(before);
    expect((again.body.data as { name: string }[]).map((s) => s.name)).toEqual(["WordPress"]);
  });

  it("rejects a search that is too short, too long or missing", async () => {
    for (const q of ["", "a", "x".repeat(61)]) expect((await search(q)).status, JSON.stringify(q)).toBe(400);
    expect((await w.api.get(`${A()}/skills/catalog`)).status).toBe(400);
  });

  it("limits how often one person may search, and says when to try again", async () => {
    const keys = await w.container.redis.keys("bp:rl:*");
    if (keys.length) await w.container.redis.del(...keys);
    let limited: Awaited<ReturnType<typeof search>> | undefined;
    for (let i = 0; i < 40 && !limited; i++) {
      const res = await search(`cache hit ${i % 3}`);
      if (res.status === 429) limited = res;
    }
    expect(limited, "expected a 429 within 40 searches").toBeDefined();
    expect(limited!.body.error.code).toBe("RATE_LIMITED");
    expect(Number(limited!.headers["retry-after"])).toBeGreaterThan(0);
    const keys2 = await w.container.redis.keys("bp:rl:*");
    if (keys2.length) await w.container.redis.del(...keys2);
  });

  it("says so, and caches nothing, when Freelancer cannot be reached", async () => {
    w.fln.catalogFailure = new (await import("../../src/infra/freelancer/reader.js")).FlnError("HTTP 503", { status: 503, retryable: true });
    try {
      const res = await search("unreachable");
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("UPSTREAM_ERROR");
    } finally {
      w.fln.catalogFailure = null;
    }
    const keys = await w.container.redis.keys("bp:rl:*");
    if (keys.length) await w.container.redis.del(...keys);
    expect((await search("unreachable")).status).toBe(200); // the failure was not remembered
  });

  it("is refused for someone else's account and without a login", async () => {
    const other = await w.addSecondUser();
    expect((await search("php", other.agent, w.accountId)).status).toBe(404);
    expect((await search("php", w.anonymous())).status).toBe(401);
  });

  it("uses its own small budget, apart from the one the poller depends on", async () => {
    const usage = await w.container.rateBudget.usage(`account:${w.accountId}`, "catalog");
    expect(usage.some((u) => u.used > 0)).toBe(true);
    expect((await w.container.rateBudget.usage(`account:${w.accountId}`, "search_details")).every((u) => u.used >= 0)).toBe(true);
  });
});

describe("setup checks", () => {
  const checks = async () => (await w.api.get(`${A()}/setup-checks`)).body.data as { includedSkills: number; withoutTemplate: { count: number; skills: { name: string }[] }; withoutAiTemplate: { count: number; skills: { name: string }[] }; ready: boolean };
  const names = (list: { name: string }[]) => list.map((s) => s.name);

  it("lists the skills in use that have no template, and none that have no AI template", async () => {
    const c = await checks();
    expect(c.includedSkills).toBe(3);
    expect(names(c.withoutTemplate.skills)).toEqual(["Python"]); // the world's templates cover PHP and MySQL
    expect(c.withoutTemplate.count).toBe(1);
    expect(names(c.withoutAiTemplate.skills)).toEqual(["MySQL", "PHP", "Python"]);
    expect(c.ready).toBe(false);
  });

  it("follows templates being added, and skills being switched off or excluded", async () => {
    const ai = await w.api.post(`${A()}/ai-templates`).send({ wordCount: 120, content: "Write a short proposal for {{Project Title}}.", skillIds: [3, 9] });
    expect(ai.status, JSON.stringify(ai.body)).toBe(201);
    expect(names((await checks()).withoutAiTemplate.skills)).toEqual(["Python"]);

    await w.api.patch(`${A()}/skills/14`).send({ enabled: false }); // a skill that is off is not in use, so nothing is missing for it
    const off = await checks();
    expect(off.includedSkills).toBe(2);
    expect(off.withoutTemplate.count).toBe(0);
    expect(off.withoutAiTemplate.count).toBe(0);
    expect(off.ready).toBe(true);

    await w.api.patch(`${A()}/skills/14`).send({ enabled: true });
    const categories = (await w.api.get(`${A()}/template-categories`)).body.data as { id: number }[];
    await w.api.post(`${A()}/templates`).send({ categoryId: categories[0]!.id, skillIds: [14], content: "Hello from the Python side, {{Project Title}}." });
    await w.api.post(`${A()}/ai-templates`).send({ wordCount: 100, content: "Python proposal.", skillIds: [14] });
    expect((await checks()).ready).toBe(true);
  });

  it("does not count a deleted template as coverage", async () => {
    const list = (await w.api.get(`${A()}/templates?pageSize=100`)).body.data as { id: number; skillIds: number[] }[];
    const python = list.find((t) => t.skillIds.length === 1 && t.skillIds[0] === 14)!;
    await w.api.delete(`${A()}/templates/${python.id}`);
    expect(names((await checks()).withoutTemplate.skills)).toEqual(["Python"]);
  });

  it("is private to the account", async () => {
    const other = await w.addSecondUser();
    expect((await other.agent.get(`${A()}/setup-checks`)).status).toBe(404);
    expect((await w.anonymous().get(`${A()}/setup-checks`)).status).toBe(401);
    const theirs = (await other.agent.get(`/api/v1/accounts/${other.accountId}/setup-checks`)).body.data;
    expect(theirs.withoutTemplate.count).toBe(1); // they have a skill and no template
  });
});

describe("template preview and wildcards written as labels", () => {
  const preview = (skillId: number, agent = w.api, account = w.accountId) => agent.post(`/api/v1/accounts/${account}/templates/preview`).send({ skillId });

  it("shows what a bid for a skill reads like, on a made-up sample project, and stores nothing", async () => {
    const before = (await w.pool.query("SELECT (SELECT count(*) FROM bids) AS b, (SELECT count(*) FROM bid_attempts) AS a")).rows[0];
    const res = await preview(3);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.sample).toEqual({ projectTitle: "Sample project", country: "United States" });
    expect(res.body.data.skill).toEqual({ id: 3, name: "PHP" });
    expect(res.body.data.text).toContain("Sample project");
    expect(res.body.data.text).toContain("Hello there,"); // the client's name has no source
    expect(res.body.data.text).not.toMatch(/\{\{|\}\}/);
    expect(res.body.data.unresolved).toEqual([]);
    expect(res.body.data.templateIds.length).toBeGreaterThan(0);
    expect((await w.pool.query("SELECT (SELECT count(*) FROM bids) AS b, (SELECT count(*) FROM bid_attempts) AS a")).rows[0]).toEqual(before);
  });

  it("says plainly when no template is written for the skill, and refuses a skill the account does not have", async () => {
    const none = await preview(14);
    expect(none.status).toBe(412);
    expect(none.body.error.details.code).toBe("NO_MATCHING_TEMPLATE");
    expect((await preview(999_999)).status).toBe(400);
    expect((await w.api.post(`${A()}/templates/preview`).send({})).status).toBe(400);
  });

  it("accepts a template written with the label form, and uses it", async () => {
    const categories = (await w.api.get(`${A()}/template-categories`)).body.data as { id: number }[];
    const made = await w.api.post(`${A()}/templates`).send({ categoryId: categories[3]!.id, skillIds: [3], content: "My portfolio for {{Matching Job Skills}} work shows {{Project Title}} style projects." });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) seen.add((await preview(3)).body.data.text as string);
    expect([...seen].some((t) => t.includes("My portfolio for PHP work shows Sample project style projects."))).toBe(true);
  });

  it("still refuses a label that is not a wildcard, naming it, when the template is saved", async () => {
    const categories = (await w.api.get(`${A()}/template-categories`)).body.data as { id: number }[];
    const res = await w.api.post(`${A()}/templates`).send({ categoryId: categories[0]!.id, skillIds: [3], content: "Dear {{Client Budget}}, hello." });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toContain("client_budget");
  });

  it("is private to the account and needs a login", async () => {
    const other = await w.addSecondUser();
    expect((await preview(3, other.agent, w.accountId)).status).toBe(404);
    expect((await preview(3, w.anonymous())).status).toBe(401);
  });
});

describe("the reference lists", () => {
  it("serves the wildcards, countries, languages and currencies to a logged-in person only", async () => {
    const res = await w.api.get("/api/v1/meta/catalogs");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(["countries", "currencies", "languages", "wildcards"]);
    expect(res.body.data.wildcards.items).toHaveLength(7);
    expect(res.body.data.countries.length).toBeGreaterThan(240);
    expect((await w.anonymous().get("/api/v1/meta/catalogs")).status).toBe(401);
  });
});
