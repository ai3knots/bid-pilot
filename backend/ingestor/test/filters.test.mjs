import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkillContext, evaluateStage1, evaluateStage2, toUsd } from "../src/filters.mjs";
import { NOW_SEC, SKILLS, accountSkills, makeConfig, makeDetails, makeProject } from "../test-support/fixtures.mjs";

const config = makeConfig();
const ctx = buildSkillContext(config, accountSkills);
const stage1 = (p, c = config, k = ctx) => evaluateStage1(p, k, c, NOW_SEC);

test("a good project passes stage 1 and reports the matched skills", () => {
  const r = stage1(makeProject());
  assert.equal(r.pass, true);
  assert.deepEqual(r.matchedSkills, ["Python"]); // PHP is on the project but not on the account: partial match is enough
});

test("no matching skill is skipped", () => {
  const r = stage1(makeProject({ jobs: [SKILLS.php] }));
  assert.equal(r.pass, false);
  assert.match(r.reasons.join(), /no matching skill/);
});

test("skill thresholds: minMatchingSkills and minMatchRatio are optional and off by default", () => {
  const onOfTwo = makeProject({ jobs: [SKILLS.python, SKILLS.php] }); // 1 of 2 skills match
  assert.equal(stage1(onOfTwo).pass, true); // defaults: one matching skill is enough (PRD FR-018)
  assert.equal(stage1(onOfTwo).totalSkills, 2);

  const two = makeConfig({ skills: { minMatchingSkills: 2 } });
  assert.match(stage1(onOfTwo, two, buildSkillContext(two, accountSkills)).reasons.join(), /only 1 of 2 skills match \(need 2\)/);

  const ratio = makeConfig({ skills: { minMatchRatio: 0.6 } });
  assert.match(stage1(onOfTwo, ratio, buildSkillContext(ratio, accountSkills)).reasons.join(), /only 1 of 2 skills match \(need 60%\)/);

  const both = makeProject({ jobs: [SKILLS.python, SKILLS.node] }); // 2 of 2 match
  assert.equal(stage1(both, ratio, buildSkillContext(ratio, accountSkills)).pass, true);
});

test("an excluded skill always blocks, even when another skill matches (FR-013)", () => {
  const c = makeConfig({ skills: { excludeNames: ["php"] } });
  const r = stage1(makeProject({ jobs: [SKILLS.python, SKILLS.php] }), c, buildSkillContext(c, accountSkills));
  assert.equal(r.pass, false);
  assert.match(r.reasons.join(), /excluded skill: PHP/);
});

test("explicit includeIds override the account skills", () => {
  const c = makeConfig({ skills: { includeIds: [3] } });
  const k = buildSkillContext(c, accountSkills);
  assert.deepEqual([...k.includeIds], [3]);
});

test("budget is compared in USD using the project's own exchange rate", () => {
  const inr = { id: 9, code: "INR", exchange_rate: 0.011 };
  assert.equal(stage1(makeProject({ currency: inr, budget: { minimum: 10000, maximum: 20000 } })).pass, true); // 220 USD
  const low = stage1(makeProject({ currency: inr, budget: { minimum: 100, maximum: 1000 } })); // 11 USD
  assert.equal(low.pass, false);
  assert.match(low.reasons.join(), /budget 11 USD < 30/);
});

test("hourly projects use the hourly minimum", () => {
  assert.equal(stage1(makeProject({ type: "hourly", budget: { minimum: 8, maximum: 12 } })).pass, true); // 12 >= 10
  assert.equal(stage1(makeProject({ type: "hourly", budget: { minimum: 3, maximum: 6 } })).pass, false);
});

test("a missing exchange rate is a skip, not a crash", () => {
  const r = stage1(makeProject({ currency: { code: "XXX" } }));
  assert.equal(r.pass, false);
  assert.match(r.reasons.join(), /cannot be converted/);
  assert.equal(toUsd(10, undefined), null);
});

test("projects older than maxProjectAgeSeconds are skipped", () => {
  const r = stage1(makeProject({ time_submitted: NOW_SEC - 5000 }));
  assert.equal(r.pass, false);
  assert.match(r.reasons.join(), /older than 900s/);
});

test("hard project rules: NDA, local, hire-me, seller KYC, bid count", () => {
  assert.match(stage1(makeProject({ upgrades: { NDA: true } })).reasons.join(), /upgrade NDA/);
  assert.match(stage1(makeProject({ local: true })).reasons.join(), /local job/);
  assert.match(stage1(makeProject({ hireme: true })).reasons.join(), /hire-me/);
  assert.match(stage1(makeProject({ is_seller_kyc_required: true })).reasons.join(), /KYC/);
  const c = makeConfig({ project: { maxBidCount: 10 } });
  assert.match(stage1(makeProject({ bid_stats: { bid_count: 11 } }), c).reasons.join(), /already 11 bids/);
});

test("pf_only is ignored at stage 1 (search reports it wrongly) and enforced at stage 2", () => {
  const p = makeProject({ upgrades: { pf_only: false } }); // what search says about a Preferred-only project
  assert.equal(stage1(p).pass, true);
  const s2 = evaluateStage2(makeDetails(p.id, { upgrades: { pf_only: true } }), config);
  assert.equal(s2.pass, false);
  assert.match(s2.reasons.join(), /Preferred Freelancers only/);
});

test("stage 2 enforces the client verification rules", () => {
  assert.equal(evaluateStage2(makeDetails(1), config).pass, true);
  const unpaid = evaluateStage2(makeDetails(1, { status: { payment_verified: false } }), config);
  assert.match(unpaid.reasons.join(), /payment not verified/);

  const strict = makeConfig({ client: { requireEmailVerified: true, requireDepositMade: true, requireIdentityVerified: true } });
  const r = evaluateStage2(makeDetails(1, { status: { email_verified: false, deposit_made: false } }), strict);
  assert.match(r.reasons.join(), /email not verified/);
  assert.match(r.reasons.join(), /no deposit made/);
  assert.match(r.reasons.join(), /identity not verified/);
});

test("stage 2 rating rule: below threshold skips, unrated follows allowUnratedClients", () => {
  const c = makeConfig({ client: { minRating: 4.5 } });
  assert.match(evaluateStage2(makeDetails(1, { overall: 3.9 }), c).reasons.join(), /rating 3.9 < 4.5/);
  assert.equal(evaluateStage2(makeDetails(1, { overall: 4.9 }), c).pass, true);

  const unrated = makeDetails(1);
  unrated.owner_info.reputation = {};
  assert.equal(evaluateStage2(unrated, c).pass, true); // allowUnratedClients is true by default
  const noUnrated = makeConfig({ client: { minRating: 4.5, allowUnratedClients: false } });
  assert.match(evaluateStage2(unrated, noUnrated).reasons.join(), /no rating/);
});

test("stage 2 country rules are case-insensitive; empty include list means all countries", () => {
  const exclude = makeConfig({ client: { excludeCountries: ["PK"] } });
  assert.match(evaluateStage2(makeDetails(1, { country: "pk" }), exclude).reasons.join(), /excluded/);
  const include = makeConfig({ client: { includeCountries: ["us", "gb"] } });
  assert.equal(evaluateStage2(makeDetails(1, { country: "GB" }), include).pass, true);
  assert.match(evaluateStage2(makeDetails(1, { country: "fr" }), include).reasons.join(), /not in allowed list/);
  assert.equal(evaluateStage2(makeDetails(1, { country: "fr" }), config).pass, true);
});

test("stage 2 without owner_info is a skip with a clear reason", () => {
  const r = evaluateStage2({ id: 1, upgrades: {} }, config);
  assert.equal(r.pass, false);
  assert.match(r.reasons.join(), /no client info/);
});
