import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, validateConfig } from "../src/config.mjs";
import { openStore } from "../src/db.mjs";
import { makeConfig } from "../test-support/fixtures.mjs";

test("the shipped default config is valid", () => {
  assert.doesNotThrow(() => loadConfig());
});

test("invalid config values are rejected with every problem listed", () => {
  const bad = makeConfig({ pollIntervalSeconds: 5, client: { ratingWindow: "last_week", minRating: "high" } });
  assert.throws(() => validateConfig(bad), (e) => {
    assert.match(e.message, /pollIntervalSeconds/);
    assert.match(e.message, /ratingWindow/);
    assert.match(e.message, /minRating/);
    return true;
  });
});

test("skill threshold values are validated", () => {
  assert.throws(() => validateConfig(makeConfig({ skills: { minMatchRatio: 1.5 } })), /minMatchRatio/);
  assert.throws(() => validateConfig(makeConfig({ skills: { minMatchingSkills: 0 } })), /minMatchingSkills/);
});

test('skills.source "config" requires includeIds', () => {
  assert.throws(() => validateConfig(makeConfig({ skills: { source: "config", includeIds: [] } })), /includeIds is empty/);
});

const base = (id, over = {}) => ({ id, firstSeenAt: 1000, decision: "skip", stage: 1, ...over });

test("a project can be stored only once", () => {
  const s = openStore(":memory:");
  s.insertProject(base(1, { title: "first" }));
  s.insertProject(base(1, { title: "second" })); // ignored
  assert.equal(s.hasProject(1), true);
  assert.equal(s.hasProject(2), false);
  assert.equal(s.db.prepare("SELECT title FROM projects WHERE id = 1").get().title, "first");
});

test("retention purge removes old rows only", () => {
  const s = openStore(":memory:");
  s.insertProject(base(1, { firstSeenAt: 100 }));
  s.insertProject(base(2, { firstSeenAt: 10 * 86400 + 100 }));
  s.purgeOlderThanDays(7, 10 * 86400 + 200);
  assert.equal(s.hasProject(1), false);
  assert.equal(s.hasProject(2), true);
});

test("summary counts decisions and computes lag percentiles", () => {
  const s = openStore(":memory:");
  [10, 20, 30, 40].forEach((lag, i) => s.insertProject(base(i + 1, { lagSeconds: lag, decision: i === 0 ? "would_bid" : "skip" })));
  const r = s.summarySince(0);
  assert.equal(r.would_bid, 1);
  assert.equal(r.skip, 3);
  assert.equal(r.lagP50, 30);
  assert.equal(r.lagCount, 4);
});
