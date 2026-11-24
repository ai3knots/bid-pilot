import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/db.mjs";
import { FlnError } from "../src/flnClient.mjs";
import { buildSkillContext } from "../src/filters.mjs";
import { pollOnce } from "../src/poller.mjs";
import { NOW_SEC, SKILLS, accountSkills, makeConfig, makeDetails, makeProject } from "../test-support/fixtures.mjs";

const SEARCH = "/api/projects/0.1/projects/active/";
const DETAILS = "/api/projects/0.1/projects/";

/** Fake read-only client. `state` can be changed between polls. */
function fakeClient(state) {
  const calls = [];
  return {
    calls,
    async get(path, params) {
      calls.push({ path, params });
      if (path === SEARCH) return { body: { result: { projects: state.search } }, rateLimit: { remaining: 150 }, ms: 1 };
      if (path === DETAILS) {
        if (state.failDetails) throw new FlnError("HTTP 500", { status: 500, retryable: true });
        return { body: { result: { projects: state.details } }, rateLimit: { remaining: 149 }, ms: 1 };
      }
      throw new Error(`unexpected path ${path}`);
    },
  };
}

function setup(state, configOverrides = {}) {
  const config = makeConfig(configOverrides);
  const store = openStore(":memory:");
  const client = fakeClient(state);
  const lines = [];
  const run = () => pollOnce({
    client, store, config,
    skillCtx: buildSkillContext(config, accountSkills),
    now: () => NOW_SEC * 1000,
    log: (l) => lines.push(l),
  });
  return { client, store, lines, run };
}

const good = (id, extra = {}) => makeProject({ id, ...extra });

test("decides each new project, makes ONE batched details call for candidates only, and logs would-bid / skip", async () => {
  const state = {
    search: [
      good(3),                                                    // candidate
      good(2, { jobs: [SKILLS.php] }),                            // no matching skill
      good(1, { time_submitted: NOW_SEC - 5000 }),                // too old
    ],
    details: [makeDetails(3)],
  };
  const { client, store, lines, run } = setup(state);
  const r = await run();

  const detailCalls = client.calls.filter((c) => c.path === DETAILS);
  assert.equal(detailCalls.length, 1);
  assert.deepEqual(detailCalls[0].params.projects, [3]); // skipped projects cost no details call
  assert.equal(detailCalls[0].params.owner_info, true);
  assert.equal(detailCalls[0].params.upgrade_details, true);

  assert.deepEqual({ n: r.newCount, w: r.wouldBid, s: r.skipped, stale: r.stale }, { n: 3, w: 1, s: 1, stale: 1 });
  assert.ok([1, 2, 3].every((id) => store.hasProject(id)));
  assert.equal(lines.filter((l) => l.includes("WOULD BID")).length, 1);
  assert.match(lines.find((l) => l.includes("#2 ")), /SKIP.*no matching skill/);
  assert.equal(lines.some((l) => l.includes("#1 ")), false); // too-old projects are stored but not logged
  assert.match(lines.find((l) => l.includes("WOULD BID")), /client: US pay=Y/);
  assert.match(lines.find((l) => l.includes("WOULD BID")), /Python \(1\/2 match\)/); // shows how many of the project's skills match
});

test("projects older than the age limit are recorded quietly and do not distort the lag statistic", async () => {
  const state = {
    search: [good(1, { time_submitted: NOW_SEC - 5000 }), good(2, { time_submitted: NOW_SEC - 30 })],
    details: [makeDetails(2)],
  };
  const { store, lines, run } = setup(state);
  await run();
  assert.equal(lines.length, 1); // only the fresh project is logged
  const s = store.summarySince(0);
  assert.equal(s.stale, 1);
  assert.equal(s.would_bid, 1);
  assert.equal(s.skip, 0);
  assert.equal(s.lagCount, 1); // the 5000 s old project is excluded
  assert.equal(s.lagP50, 30);
  assert.equal(store.db.prepare("SELECT stale FROM projects WHERE id = 1").get().stale, 1);
});

test("lag is not recorded for the first poll (measureLag false), because those projects pre-date the watch", async () => {
  const state = { search: [good(3, { time_submitted: NOW_SEC - 42 })], details: [makeDetails(3)] };
  const { store, client, lines } = setup(state);
  const config = makeConfig();
  await pollOnce({ client, store, config, skillCtx: buildSkillContext(config, accountSkills), now: () => NOW_SEC * 1000, log: (l) => lines.push(l), measureLag: false });
  assert.equal(store.summarySince(0).lagCount, 0);
  assert.equal(store.summarySince(0).would_bid, 1);
});

test("a client with no reviews (overall 0) counts as unrated, not as a rating of 0", async () => {
  const state = { search: [good(3)], details: [makeDetails(3, { overall: 0 })] };
  const { lines, run } = setup(state, { client: { minRating: 4.5, allowUnratedClients: true } });
  await run();
  assert.match(lines[0], /WOULD BID.*rating=none/);
});

test("the search asks for the newest projects with the account's skill ids", async () => {
  const { client, run } = setup({ search: [], details: [] });
  await run();
  const p = client.calls[0].params;
  assert.deepEqual(p.jobs, [1, 2]);
  assert.equal(p.sort_field, "time_updated");
  assert.equal(p.limit, 50);
});

test("a project is stored once: a second poll with the same results does nothing", async () => {
  const state = { search: [good(3)], details: [makeDetails(3)] };
  const { client, store, run } = setup(state);
  await run();
  const callsAfterFirst = client.calls.length;
  const r = await run();
  assert.equal(r.newCount, 0);
  assert.equal(client.calls.length, callsAfterFirst + 1); // only the search call
  assert.equal(store.summarySince(0).would_bid, 1);
});

test("Preferred-only is caught from the details call even though search says pf_only=false", async () => {
  const state = { search: [good(3, { upgrades: { pf_only: false } })], details: [makeDetails(3, { upgrades: { pf_only: true } })] };
  const { lines, run } = setup(state);
  const r = await run();
  assert.equal(r.wouldBid, 0);
  assert.match(lines[0], /SKIP.*Preferred Freelancers only/);
});

test("client rules from the config are applied after the details call", async () => {
  const state = { search: [good(3)], details: [makeDetails(3, { status: { payment_verified: false } })] };
  const { lines, run } = setup(state);
  await run();
  assert.match(lines[0], /SKIP.*payment not verified/);
});

test("if the details call fails nothing is stored for the candidates, so the next poll retries them", async () => {
  const state = { search: [good(3), good(2, { jobs: [SKILLS.php] })], details: [makeDetails(3)], failDetails: true };
  const { store, run } = setup(state);

  await assert.rejects(run, (e) => e instanceof FlnError && e.retryable);
  assert.equal(store.hasProject(3), false); // candidate: retried later
  assert.equal(store.hasProject(2), true);  // already-final skip: kept

  state.failDetails = false;
  const r = await run();
  assert.equal(r.wouldBid, 1);
  assert.equal(store.hasProject(3), true);
});

test("a candidate the details call does not return is left unstored (retried while still fresh)", async () => {
  const state = { search: [good(3)], details: [] };
  const { store, run } = setup(state);
  const r = await run();
  assert.equal(r.wouldBid, 0);
  assert.equal(store.hasProject(3), false);
});

test("details calls are chunked by detailsBatchSize", async () => {
  const search = [10, 11, 12, 13, 14].map((id) => good(id));
  const state = { search, details: search.map((p) => makeDetails(p.id)) };
  const { client, run } = setup(state, { detailsBatchSize: 2 });
  const r = await run();
  assert.equal(client.calls.filter((c) => c.path === DETAILS).length, 3); // 2 + 2 + 1
  assert.equal(r.wouldBid, 5);
});

test("untrusted titles are sanitised in the log (no control characters, no escape codes)", async () => {
  const state = { search: [good(3, { title: "Evil\u001b[31m title\r\nSECOND LINE" })], details: [makeDetails(3)] };
  const { lines, run } = setup(state);
  await run();
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /[\u0000-\u001f\u007f]/);
});

test("detection lag (seen minus posted) is recorded for the summary", async () => {
  const state = { search: [good(3, { time_submitted: NOW_SEC - 42 })], details: [makeDetails(3)] };
  const { store, run } = setup(state);
  await run();
  const s = store.summarySince(0);
  assert.equal(s.lagP50, 42);
  assert.equal(s.lagCount, 1);
});
