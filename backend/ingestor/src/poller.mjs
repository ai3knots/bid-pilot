// One poll cycle. Dependencies are injected so tests can run it without the network or a clock.
// DRY RUN: this module only reads from Freelancer. It has no code path that places a bid.
import { evaluateStage1, evaluateStage2, formatClient, projectAgeSeconds } from "./filters.mjs";

const SEARCH_PATH = "/api/projects/0.1/projects/active/";
const DETAILS_PATH = "/api/projects/0.1/projects/";

// Titles come from strangers. Strip control characters so they cannot mess with the terminal.
const clean = (s, max = 70) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const asList = (x) => (Array.isArray(x) ? x : Object.values(x ?? {}));
const chunk = (arr, size) => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, i * size + size));

function describeBudget(p) {
  const b = p.budget ?? {};
  const range = b.maximum !== undefined && b.maximum !== b.minimum ? `${b.minimum}-${b.maximum}` : `${b.minimum ?? b.maximum ?? "?"}`;
  return `${p.type} ${range} ${p.currency?.code ?? "?"}`;
}

function row(p, nowSec, decision, stage, reasons, client, stale = false, measureLag = true) {
  const submitted = p.time_submitted ?? p.submitdate ?? null;
  return {
    id: p.id,
    firstSeenAt: nowSec,
    timeSubmitted: submitted,
    // Detection lag only means something for projects that appeared AFTER we started watching. On the first
    // poll every project was posted before we looked, so its age says nothing about how fast we detect.
    lagSeconds: submitted === null || stale || !measureLag ? null : nowSec - submitted,
    stale,
    title: clean(p.title, 200),
    type: p.type,
    currency: p.currency?.code,
    budgetMin: p.budget?.minimum,
    budgetMax: p.budget?.maximum,
    bidCount: p.bid_stats?.bid_count ?? 0,
    skills: (p.jobs ?? []).map((j) => j.name),
    decision,
    stage,
    reasons,
    client,
    payload: JSON.stringify(p),
  };
}

/**
 * Fetches the newest matching projects, decides on each new one, stores it, and logs one line per decision.
 * Returns counts for the heartbeat line. Throws FlnError on API failure (caller handles back-off).
 */
export async function pollOnce({ client, store, config, skillCtx, now = () => Date.now(), log = console.log, measureLag = true }) {
  const startedMs = now();
  const nowSec = Math.floor(startedMs / 1000);
  const mk = (p, decision, stage, reasons, clientInfo, stale = false) => row(p, nowSec, decision, stage, reasons, clientInfo, stale, measureLag);

  // 1. Newest projects that carry at least one of our skills (server-side OR filter).
  const search = await client.get(SEARCH_PATH, {
    jobs: [...skillCtx.includeIds],
    limit: config.searchLimit,
    sort_field: "time_updated",
    job_details: true,
    full_description: true,
    compact: true,
  });
  const projects = asList(search.body?.result?.projects);
  const fresh = projects.filter((p) => !store.hasProject(p.id)).sort((a, b) => a.id - b.id); // oldest first

  // 2. Stage 1: search-data checks. Skipped projects are final; the rest need client details.
  //    Projects already older than the age limit are recorded quietly (no log line): on a cold start the
  //    newest 50 are mostly old, and logging each one would bury the decisions that matter.
  const candidates = [];
  let skipped = 0;
  let stale = 0;
  for (const p of fresh) {
    const age = projectAgeSeconds(p, nowSec);
    if (age !== null && age > config.maxProjectAgeSeconds) {
      store.insertProject(mk(p, "skip", 1, [`older than ${config.maxProjectAgeSeconds}s (${age}s)`], null, true));
      stale++;
      continue;
    }
    const s1 = evaluateStage1(p, skillCtx, config, nowSec);
    if (s1.pass) {
      candidates.push({ p, s1 });
    } else {
      store.insertProject(mk(p, "skip", 1, s1.reasons, null));
      skipped++;
      log(formatLine(nowSec, "SKIP", p, `reasons: ${s1.reasons.join("; ")}`, nowSec));
    }
  }

  // 3. Stage 2: ONE batched details call per chunk (owner_info + upgrade_details). Nothing is stored for a
  //    candidate until its details arrive, so a failed call means it is retried on the next poll.
  let wouldBid = 0;
  for (const group of chunk(candidates, config.detailsBatchSize)) {
    const details = await client.get(DETAILS_PATH, {
      projects: group.map((c) => c.p.id),
      owner_info: true,
      upgrade_details: true,
      compact: true,
    });
    const byId = new Map(asList(details.body?.result?.projects).map((d) => [d.id, d]));
    for (const { p, s1 } of group) {
      const d = byId.get(p.id);
      if (!d) continue; // not returned: leave unstored, retry next poll (the age rule ends the retries)
      const s2 = evaluateStage2(d, config);
      const decision = s2.pass ? "would_bid" : "skip";
      store.insertProject(mk(p, decision, 2, s2.reasons, s2.client));
      if (s2.pass) {
        wouldBid++;
        log(formatLine(nowSec, "WOULD BID", p, `skills: ${s1.matchedSkills.join(", ")} (${s1.matchedSkills.length}/${s1.totalSkills} match) | ${formatClient(s2.client)}`, nowSec));
      } else {
        skipped++;
        log(formatLine(nowSec, "SKIP", p, `reasons: ${s2.reasons.join("; ")} | ${formatClient(s2.client)}`, nowSec));
      }
    }
  }

  const result = {
    returned: projects.length,
    newCount: fresh.length,
    wouldBid,
    skipped,
    stale,
    remaining: search.rateLimit.remaining,
    ms: now() - startedMs,
  };
  store.recordPoll({ at: nowSec, ok: true, ...result });
  return result;
}

function formatLine(nowSec, tag, p, tail, seenSec) {
  const age = projectAgeSeconds(p, seenSec);
  const seen = age === null ? "" : ` | posted ${age}s ago`;
  return `${new Date(nowSec * 1000).toISOString()} ${tag.padEnd(9)} #${p.id} | "${clean(p.title)}" | ${describeBudget(p)} | ${tail}${seen}`;
}
