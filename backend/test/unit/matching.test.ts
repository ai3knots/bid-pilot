import { describe, expect, it } from "vitest";
import { REASON, budgetUsd, evaluateStage1, evaluateStage2, type ReasonCode } from "../../src/modules/matching/index.js";
import { NOW, client, profile, project } from "../helpers/factories.js";

const MAX_AGE = 900;
const s1 = (p = project(), pr = profile()) => evaluateStage1(p, pr, NOW, MAX_AGE);
const codes = (r: { reasons: { code: ReasonCode }[] }) => r.reasons.map((x) => x.code);

describe("stage 1 (search data only)", () => {
  it("passes a fresh, matching, well-funded project", () => {
    const r = s1();
    expect(r.pass).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.matchedSkills.map((s) => s.name)).toEqual(["PHP", "MySQL"]);
    expect(r.budgetUsd).toBe(750);
  });

  it("one matching skill is enough (PRD FR-018)", () => {
    expect(s1(project({ skills: [{ id: 3, name: "PHP" }, { id: 1, name: "A" }, { id: 2, name: "B" }, { id: 4, name: "C" }] })).pass).toBe(true);
  });

  it.each<[string, Parameters<typeof project>[0], ReasonCode]>([
    ["status", { status: "closed" }, REASON.STATUS_NOT_ACTIVE],
    ["type", { type: "contest" }, REASON.TYPE_NOT_SUPPORTED],
    ["local", { isLocal: true }, REASON.LOCAL_JOB],
    ["hire-me", { isHireMe: true }, REASON.HIRE_ME],
    ["KYC", { sellerKycRequired: true }, REASON.KYC_REQUIRED],
    ["NDA", { upgrades: { NDA: true } }, REASON.UPGRADE_BLOCKED],
    ["sealed", { upgrades: { sealed: true } }, REASON.UPGRADE_BLOCKED],
    ["non-public", { upgrades: { nonpublic: true } }, REASON.UPGRADE_BLOCKED],
    ["qualified", { upgrades: { qualified: true } }, REASON.UPGRADE_BLOCKED],
    ["no skill", { skills: [{ id: 500, name: "Other" }] }, REASON.NO_MATCHING_SKILL],
    ["no skills at all", { skills: [] }, REASON.NO_MATCHING_SKILL],
    ["too old", { postedAt: new Date(NOW.getTime() - 901_000) }, REASON.TOO_OLD],
    ["no rate", { exchangeRate: null }, REASON.BUDGET_UNCONVERTIBLE],
    ["no budget", { budgetMin: null, budgetMax: null }, REASON.BUDGET_UNCONVERTIBLE],
    ["cheap", { budgetMin: 5, budgetMax: 20 }, REASON.BUDGET_TOO_LOW],
  ])("skips: %s", (_name, over, code) => {
    const r = s1(project(over));
    expect(r.pass).toBe(false);
    expect(codes(r)).toContain(code);
  });

  it("an upgrade that is false does not block, and pf_only is left to stage 2 (search under-reports it)", () => {
    expect(s1(project({ upgrades: { NDA: false, pf_only: true } })).pass).toBe(true);
  });

  it("reports every reason at once, with readable messages", () => {
    const r = s1(project({ isLocal: true, isHireMe: true, budgetMax: 10, budgetMin: 5 }));
    expect(codes(r)).toEqual([REASON.LOCAL_JOB, REASON.HIRE_ME, REASON.BUDGET_TOO_LOW]);
    expect(r.reasons.every((x) => x.message.length > 5)).toBe(true);
  });

  it("an excluded skill always blocks, even when other skills match (PRD FR-013)", () => {
    const r = s1(project(), profile({ excluded: [77] }));
    expect(codes(r)).toEqual([REASON.EXCLUDED_SKILL]);
    expect(r.reasons[0]?.message).toContain("Shopify");
  });

  it("a skill that is not included and switched on does not count", () => {
    expect(codes(s1(project(), profile({ included: [9] })))).toEqual([]);
    expect(codes(s1(project(), profile({ included: [] })))).toEqual([REASON.NO_MATCHING_SKILL]);
  });

  it("applies the skill thresholds", () => {
    expect(codes(s1(project(), profile({ filters: { minMatchingSkills: 3 } })))).toEqual([REASON.TOO_FEW_SKILLS]);
    expect(codes(s1(project(), profile({ filters: { minMatchRatio: 0.9 } })))).toEqual([REASON.LOW_SKILL_RATIO]);
    expect(codes(s1(project(), profile({ filters: { minMatchRatio: 0.66 } })))).toEqual([]); // 2 of 3 = 0.667
  });

  it("compares the budget in USD, converting from the project's currency", () => {
    const inr = project({ currencyCode: "INR", exchangeRate: 0.010769, budgetMin: 1500, budgetMax: 12_500 });
    expect(budgetUsd(inr)).toBeCloseTo(134.61, 1);
    expect(s1(inr).pass).toBe(true);
    expect(codes(s1(inr, profile({ filters: { minFixedUsd: 200 } })))).toEqual([REASON.BUDGET_TOO_LOW]);
    expect(budgetUsd(project({ budgetMax: null, budgetMin: 100 }))).toBe(100); // top of the range, or the minimum if there is no top
  });

  it("uses the hourly minimum for hourly projects", () => {
    const hourly = project({ type: "hourly", budgetMin: 8, budgetMax: 15 });
    expect(s1(hourly).pass).toBe(true);
    expect(codes(s1(hourly, profile({ filters: { minHourlyUsd: 20 } })))).toEqual([REASON.BUDGET_TOO_LOW]);
  });

  it("decides each account by its own profile", () => {
    const p = project({ skills: [{ id: 3, name: "PHP" }] });
    expect(s1(p, profile({ included: [3] })).pass).toBe(true);
    expect(s1(p, profile({ included: [14] })).pass).toBe(false);
    expect(s1(p, profile({ included: [3], filters: { minFixedUsd: 5000 } })).pass).toBe(false);
  });
});

describe("stage 2 (client details)", () => {
  const s2 = (c = client(), pr = profile()) => evaluateStage2(c, pr);

  it("passes a verified client", () => {
    expect(s2()).toEqual({ pass: true, reasons: [] });
  });

  it("skips when Freelancer returned no client information", () => {
    expect(evaluateStage2(null, profile())).toMatchObject({ pass: false, reasons: [{ code: REASON.NO_CLIENT_INFO }] });
  });

  it("skips Preferred-only projects, using the authoritative flag from the details call", () => {
    expect(codes(s2(client({ upgrades: { pf_only: true } })))).toEqual([REASON.PREFERRED_ONLY]);
    expect(codes(s2(client({ upgrades: { pf_only: false } })))).toEqual([]);
  });

  it("re-checks the blocked upgrades with the authoritative flags", () => {
    expect(codes(s2(client({ upgrades: { NDA: true } })))).toEqual([REASON.UPGRADE_BLOCKED]);
  });

  it("enforces each verification requirement only when it is switched on", () => {
    const weak = client({ paymentVerified: false, emailVerified: false, depositMade: false, identityVerified: false });
    expect(codes(s2(weak))).toEqual([REASON.PAYMENT_NOT_VERIFIED]); // the default requires payment only
    const strict = profile({ filters: { requireEmailVerified: true, requireDepositMade: true, requireIdentityVerified: true } });
    expect(codes(s2(weak, strict))).toEqual([REASON.PAYMENT_NOT_VERIFIED, REASON.EMAIL_NOT_VERIFIED, REASON.NO_DEPOSIT, REASON.IDENTITY_NOT_VERIFIED]);
    expect(s2(weak, profile({ filters: { requirePaymentVerified: false } })).pass).toBe(true);
  });

  it("applies the minimum rating in the chosen window", () => {
    const c = client({ rating: { entireHistory: 4.8, last12months: 3.9, last3months: null } });
    expect(s2(c, profile({ filters: { minRating: 4.5, ratingWindow: "entire_history" } })).pass).toBe(true);
    expect(codes(s2(c, profile({ filters: { minRating: 4.5, ratingWindow: "last12months" } })))).toEqual([REASON.RATING_TOO_LOW]);
  });

  it("treats a client with no reviews as unrated, allowed or not as the account chooses (PRD FR-091)", () => {
    const unrated = client({ rating: { entireHistory: null, last12months: null, last3months: null } });
    expect(s2(unrated, profile({ filters: { minRating: 4.5, allowUnratedClients: true } })).pass).toBe(true);
    expect(codes(s2(unrated, profile({ filters: { minRating: 4.5, allowUnratedClients: false } })))).toEqual([REASON.CLIENT_UNRATED]);
    expect(s2(unrated, profile({ filters: { minRating: null, allowUnratedClients: false } })).pass).toBe(true); // no rating filter, no effect
  });

  it("applies country include and exclude lists, case-insensitively", () => {
    expect(codes(s2(client({ countryCode: "pk" }), profile({ filters: { excludeCountries: ["PK"] } })))).toEqual([REASON.COUNTRY_EXCLUDED]);
    expect(codes(s2(client({ countryCode: "US" }), profile({ filters: { includeCountries: ["CA", "GB"] } })))).toEqual([REASON.COUNTRY_NOT_ALLOWED]);
    expect(s2(client({ countryCode: "gb" }), profile({ filters: { includeCountries: ["CA", "GB"] } })).pass).toBe(true);
    expect(codes(s2(client({ countryCode: null }), profile({ filters: { includeCountries: ["CA"] } })))).toEqual([REASON.COUNTRY_NOT_ALLOWED]);
    expect(s2(client({ countryCode: null }), profile({ filters: { excludeCountries: ["PK"] } })).pass).toBe(true);
  });

  it("skips blacklisted client usernames and clients below the review floor", () => {
    expect(codes(s2(client({ username: "BadActor" }), profile({ filters: { blockedClientUsernames: ["badactor"] } })))).toEqual([REASON.CLIENT_BLOCKED]);
    expect(s2(client({ username: "ok" }), profile({ filters: { blockedClientUsernames: ["badactor"] } })).pass).toBe(true);
    expect(s2(client({ username: null }), profile({ filters: { blockedClientUsernames: ["badactor"] } })).pass).toBe(true);
    expect(codes(s2(client({ reviewCount: { entireHistory: 2, last12months: null, last3months: null } }), profile({ filters: { minClientReviews: 5 } })))).toEqual([
      REASON.TOO_FEW_REVIEWS,
    ]);
    expect(s2(client({ reviewCount: { entireHistory: 5, last12months: null, last3months: null } }), profile({ filters: { minClientReviews: 5 } })).pass).toBe(true);
    expect(s2(client({ reviewCount: { entireHistory: null, last12months: null, last3months: null } }), profile({ filters: { minClientReviews: 5 } })).pass).toBe(true);
  });
});
