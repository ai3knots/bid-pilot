import { describe, expect, it } from "vitest";
import { filterBody, filterPatch } from "../../src/modules/filters/filters.dto.js";
import { applyInheritance } from "../../src/modules/filters/filters.inherit.js";
import { evaluateStage1, REASON } from "../../src/modules/matching/index.js";
import { firstExcludedKeyword } from "../../src/modules/matching/matching.rules.js";
import { NOW, defaultFilters, profile, project } from "../helpers/factories.js";

const codes = (p: ReturnType<typeof project>, filters = {}) => evaluateStage1(p, profile({ included: [3], filters }), NOW, 900).reasons.map((r) => r.code);
const base = project({ skills: [{ id: 3, name: "PHP" }], budgetMin: 250, budgetMax: 750, exchangeRate: 1, language: "en", currencyCode: "USD", title: "Build a web shop", description: "We sell shoes online." });

describe("excluded languages", () => {
  it("skips a project in an excluded language, whatever the case, and keeps the rest", () => {
    expect(codes(base, { excludeLanguages: ["es"] })).toEqual([]);
    expect(codes({ ...base, language: "es" }, { excludeLanguages: ["es"] })).toContain(REASON.LANGUAGE_EXCLUDED);
    expect(codes({ ...base, language: "ES" }, { excludeLanguages: ["es"] })).toContain(REASON.LANGUAGE_EXCLUDED);
  });

  it("cannot exclude a project whose language is unknown", () => {
    expect(codes({ ...base, language: null }, { excludeLanguages: ["es", "en"] })).not.toContain(REASON.LANGUAGE_EXCLUDED);
  });
});

describe("excluded currencies", () => {
  it("skips a project priced in an excluded currency", () => {
    expect(codes({ ...base, currencyCode: "INR", exchangeRate: 0.012, budgetMin: 25_000, budgetMax: 75_000 }, { excludeCurrencies: ["INR"] })).toContain(REASON.CURRENCY_EXCLUDED);
    expect(codes(base, { excludeCurrencies: ["INR"] })).toEqual([]);
    expect(codes({ ...base, currencyCode: "inr" }, { excludeCurrencies: ["INR"] })).toContain(REASON.CURRENCY_EXCLUDED);
  });
});

describe("excluded keywords", () => {
  const rule = (keyword: string, scope: "both" | "title" | "description" = "both") => ({ keyword, scope });

  it("matches the title, the description or both, depending on the rule's scope", () => {
    expect(firstExcludedKeyword(base, [rule("shoes", "description")])).toMatchObject({ keyword: "shoes" });
    expect(firstExcludedKeyword(base, [rule("shoes", "title")])).toBeNull();
    expect(firstExcludedKeyword(base, [rule("web shop", "title")])).not.toBeNull();
    expect(firstExcludedKeyword(base, [rule("web shop", "description")])).toBeNull();
    expect(firstExcludedKeyword(base, [rule("online"), rule("zzz")])).toMatchObject({ keyword: "online" });
  });

  it("ignores case, and matches part of a word (a keyword is text, not a whole word)", () => {
    expect(firstExcludedKeyword(base, [rule("SHOES")])).not.toBeNull();
    expect(firstExcludedKeyword(base, [rule("shop")])).not.toBeNull();
  });

  it("matches nothing with no rules, and never matches a blank rule", () => {
    expect(firstExcludedKeyword(base, [])).toBeNull();
    expect(firstExcludedKeyword(base, [rule("   ")])).toBeNull();
  });

  it("turns into a skip reason that names the keyword", () => {
    const reasons = evaluateStage1(base, profile({ included: [3], filters: { excludedKeywords: [rule("shoes", "description")] } }), NOW, 900).reasons;
    expect(reasons).toEqual([expect.objectContaining({ code: REASON.KEYWORD_EXCLUDED, message: expect.stringContaining('"shoes"') })]);
  });

  it("treats a keyword as text: regular-expression characters mean nothing", () => {
    expect(firstExcludedKeyword({ title: "a.b", description: "" }, [rule(".")])).not.toBeNull(); // a plain dot, found in "a.b"
    expect(firstExcludedKeyword({ title: "abc", description: "" }, [rule(".*")])).toBeNull(); // would match everything as a pattern
    expect(firstExcludedKeyword({ title: "abc", description: "" }, [rule("(")])).toBeNull(); // would throw as a pattern
  });
});

describe("AI filters that take settings from the bid filters", () => {
  const bid = defaultFilters({ requirePaymentVerified: true, requireEmailVerified: true, minRating: 4, ratingWindow: "last12months", allowUnratedClients: false, minFixedUsd: 100, minHourlyUsd: 20, excludeCountries: ["PK"] });
  const ai = defaultFilters({ requirePaymentVerified: false, requireEmailVerified: false, minRating: null, minFixedUsd: 500, minHourlyUsd: 50, excludeCountries: [], includeCountries: ["US"] });

  it("applies the AI set's own values when nothing is inherited", () => {
    expect(applyInheritance({ ...ai, inheritFields: [] }, bid)).toEqual({ ...ai, inheritFields: [] });
  });

  it("takes each inherited group from the bid set, and only those", () => {
    const out = applyInheritance({ ...ai, inheritFields: ["payment", "minFixed"] }, bid);
    expect(out.requirePaymentVerified).toBe(true);
    expect(out.minFixedUsd).toBe(100);
    expect(out.requireEmailVerified).toBe(false); // not inherited
    expect(out.minHourlyUsd).toBe(50); // not inherited
  });

  it("takes the whole rating group together, and both country lists together", () => {
    const out = applyInheritance({ ...ai, inheritFields: ["rating", "countries"] }, bid);
    expect([out.minRating, out.ratingWindow, out.allowUnratedClients]).toEqual([4, "last12months", false]);
    expect([out.includeCountries, out.excludeCountries]).toEqual([[], ["PK"]]);
  });

  it("takes everything inheritable when everything is inherited, and leaves the rest of the AI set alone", () => {
    const out = applyInheritance({ ...ai, excludeLanguages: ["fr"], minMatchingSkills: 3, inheritFields: ["payment", "email", "deposit", "rating", "minFixed", "minHourly", "countries"] }, bid);
    expect(out).toMatchObject({ requirePaymentVerified: true, requireEmailVerified: true, minRating: 4, minFixedUsd: 100, minHourlyUsd: 20, excludeCountries: ["PK"] });
    expect(out).toMatchObject({ excludeLanguages: ["fr"], minMatchingSkills: 3 });
  });

  it("does not change either input", () => {
    const aiIn = { ...ai, inheritFields: ["payment" as const] };
    const copy = structuredClone(aiIn);
    const bidCopy = structuredClone(bid);
    applyInheritance(aiIn, bid);
    expect(aiIn).toEqual(copy);
    expect(bid).toEqual(bidCopy);
  });
});

describe("filter bodies", () => {
  const full = { ...defaultFilters() } as Record<string, unknown>;
  delete full["excludeLanguages"];
  delete full["excludeCurrencies"];
  delete full["excludedKeywords"];
  delete full["blockedClientUsernames"];
  delete full["minClientReviews"];
  delete full["inheritFields"];

  it("a full replacement may leave out the newer fields, and they become empty", () => {
    expect(filterBody.parse(full)).toMatchObject({
      excludeLanguages: [],
      excludeCurrencies: [],
      excludedKeywords: [],
      blockedClientUsernames: [],
      minClientReviews: 0,
      inheritFields: [],
    });
  });

  it("a partial update leaves out what it does not send (the newer fields do not reset to empty)", () => {
    const parsed = filterPatch.parse({ minFixedUsd: 5 });
    expect(Object.keys(parsed)).toEqual(["minFixedUsd"]);
  });

  it("cleans languages, currencies and keywords: case, spaces and duplicates", () => {
    const parsed = filterBody.parse({
      ...full,
      excludeLanguages: [" ES ", "es", "pt-BR"],
      excludeCurrencies: ["inr", " INR", "usd"],
      excludedKeywords: [{ keyword: "  Casino " }, { keyword: "casino", scope: "both" }, { keyword: "casino", scope: "title" }],
      inheritFields: ["payment", "payment", "rating"],
    });
    expect(parsed.excludeLanguages).toEqual(["es", "pt-br"]);
    expect(parsed.excludeCurrencies).toEqual(["INR", "USD"]);
    expect(parsed.excludedKeywords).toEqual([
      { keyword: "Casino", scope: "both" },
      { keyword: "casino", scope: "title" },
    ]);
    expect(parsed.inheritFields).toEqual(["payment", "rating"]);
  });

  it("rejects what cannot be a language, a currency, a keyword or an inheritable group", () => {
    const bad = (extra: object) => filterPatch.safeParse(extra).success;
    expect(bad({ excludeLanguages: ["english"] })).toBe(false);
    expect(bad({ excludeLanguages: ["e"] })).toBe(false);
    expect(bad({ excludeCurrencies: ["DOLLAR"] })).toBe(false);
    expect(bad({ excludeCurrencies: ["us"] })).toBe(false);
    expect(bad({ excludedKeywords: [{ keyword: "a" }] })).toBe(false);
    expect(bad({ excludedKeywords: [{ keyword: "x".repeat(81) }] })).toBe(false);
    expect(bad({ excludedKeywords: [{ keyword: "okay", scope: "everywhere" }] })).toBe(false);
    expect(bad({ excludedKeywords: Array.from({ length: 201 }, (_, i) => ({ keyword: `word${i}` })) })).toBe(false);
    expect(bad({ inheritFields: ["identity"] })).toBe(false);
  });
});
