// BidPilot API probe: READ-ONLY. Only GET requests. Never places a bid.
//
// Run:   node --env-file=backend/.env backend/spikes/probe.mjs
// Watch: node --env-file=backend/.env backend/spikes/probe.mjs --watch=10   (poll for 10 minutes)
//
// Env:   FLN_TOKEN (required)   FLN_BASE (optional, default https://www.freelancer.com)
//
// The token is only ever sent in the request header. It is never printed or saved.
// Raw responses are saved to backend/spikes/samples/ (git-ignored; may hold personal data).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN = process.env.FLN_TOKEN;
const BASE = (process.env.FLN_BASE || "https://www.freelancer.com").replace(/\/+$/, "");
const watchArg = process.argv.find((a) => a.startsWith("--watch="));
const WATCH_MIN = watchArg ? Number(watchArg.split("=")[1]) : 0;

if (!TOKEN) {
  console.error("FLN_TOKEN is not set. Run with: node --env-file=backend/.env backend/spikes/probe.mjs");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, "samples");
mkdirSync(samplesDir, { recursive: true });

const rows = [];

function buildUrl(path, params = {}) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(`${k}[]`, String(x)));
    else u.searchParams.append(k, v === true ? "true" : String(v));
  }
  return u;
}

// /users/0.1/self/ holds email, address, date of birth and document fields. Keep only an allow-list.
function redactSelf(b) {
  const r = b?.result;
  if (!r || typeof r !== "object") return b; // error bodies carry no personal data
  const keep = ["id", "jobs", "status", "limited_account", "bid_quality_details", "membership_package", "suspended",
    "user_sanctions", "freelancer_verified_status", "primary_currency", "registration_completed", "is_payment_confirmation_required"];
  return {
    _note: "redacted: only allow-listed fields kept",
    result: Object.fromEntries(keep.filter((k) => k in r).map((k) => [k, r[k]])),
    shape: shape(r, 1),
  };
}

async function get(name, path, params) {
  const url = buildUrl(path, params);
  const t0 = Date.now();
  let res, text, body;
  try {
    res = await fetch(url, { headers: { "freelancer-oauth-v1": TOKEN } });
    text = await res.text();
  } catch (e) {
    rows.push({ name, status: "NETWORK", ms: Date.now() - t0, note: e.cause?.code || e.message });
    return null;
  }
  const ms = Date.now() - t0;
  try { body = JSON.parse(text); } catch { body = null; }
  if (body) writeFileSync(join(samplesDir, `${name}.json`), JSON.stringify(name.startsWith("01") ? redactSelf(body) : body, null, 2));
  rows.push({
    name,
    status: res.status,
    ms,
    limit: res.headers.get("ratelimit-limit") ?? "-",
    remaining: res.headers.get("ratelimit-remaining") ?? "-",
    note: res.ok ? "" : `${body?.error_code ?? ""} ${body?.message ?? ""}`.trim(),
  });
  return res.ok ? body : null;
}

const keys = (o) => (o && typeof o === "object" ? Object.keys(o).sort().join(", ") : String(o));
// Types only, never values: safe to print.
function shape(v, depth = 2) {
  if (Array.isArray(v)) return v.length ? [shape(v[0], depth - 1)] : [];
  if (v && typeof v === "object") {
    return depth <= 0 ? "object" : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x, depth - 1)]));
  }
  return v === null ? "null" : typeof v;
}
const ts = (p) => p.time_submitted ?? p.submitdate ?? null;

// 1. Self: scopes, skills, membership, bid quality, account limits
const self = await get("01-self", "/api/users/0.1/self/", {
  jobs: true, status: true, membership_details: true,
  bid_quality_details: true, limited_account: true, country_details: true,
});
let selfId = self?.result?.id;
console.log("\n[self] result keys:", keys(self?.result));
if (self?.result?.jobs) console.log("[self] skill count:", self.result.jobs.length);
if (!self) {
  // Diagnose the 403: retry with no projections to see whether the scope or a projection is the problem.
  const bare = await get("01b-self-bare", "/api/users/0.1/self/");
  selfId = bare?.result?.id;
  console.log("[self-bare] ok:", !!bare, "| result keys:", keys(bare?.result));
}

// 2. Newest projects with client details
const searchParams = {
  limit: 10, compact: true, sort_field: "time_updated",
  job_details: true, full_description: true, user_details: true,
  user_country_details: true, user_status: true, user_employer_reputation: true,
};
const s1 = await get("02-search-active", "/api/projects/0.1/projects/active/", searchParams);
const projects = s1?.result?.projects ?? [];
console.log("\n[search] result keys:", keys(s1?.result));
if (projects[0]) {
  console.log("[search] project keys:", keys(projects[0]));
  const users = s1?.result?.users ?? {};
  const uKeys = Object.keys(users);
  console.log("[search] users map entries:", uKeys.length, "for", projects.length, "projects");
  const p0 = projects[0];
  const link = Object.keys(p0).filter((k) => uKeys.includes(String(p0[k])));
  console.log("[search] project fields whose value is a users-map key:", link.join(", ") || "none");
  if (uKeys[0]) console.log("[search] client shape:", JSON.stringify(shape(users[uKeys[0]], 3)));
  console.log("[search] shapes:", JSON.stringify({
    bid_stats: shape(p0.bid_stats), budget: shape(p0.budget), location: shape(p0.location),
    true_location: shape(p0.true_location), upgrades: shape(p0.upgrades), job0: shape(p0.jobs?.[0], 2),
  }));
  const now = Date.now() / 1000;
  const sub = projects.map(ts).filter(Boolean);
  const ordered = sub.every((v, i) => i === 0 || sub[i - 1] >= v);
  console.log("[search] ordered by submit time desc:", ordered);
  console.log("[search] age in seconds of top 5 (now - submitted):", projects.slice(0, 5).map((p) => Math.round(now - ts(p))).join(", "));
  console.log("[search] time_updated - time_submitted (top 5):", projects.slice(0, 5).map((p) => p.time_updated - ts(p)).join(", "));
  console.log("[search] time_free_bids_expire - time_submitted (top 5):", projects.slice(0, 5).map((p) => p.time_free_bids_expire - ts(p)).join(", "));
}

// 3. Bid info for the newest project (read-only)
for (const [i, p] of projects.slice(0, 3).entries()) {
  const b = await get(`03-bidinfo-${i}`, `/api/projects/0.1/projects/${p.id}/bidinfo/`);
  const r = b?.result ?? {};
  console.log(`\n[bidinfo ${i}] type=${p.type} currency=${p.currency?.code} budget=${JSON.stringify(p.budget)} bidperiod=${p.bidperiod}`);
  console.log(`[bidinfo ${i}] numbers:`, JSON.stringify({
    minimum_bid: r.minimum_bid, maximum_bid: r.maximum_bid, range: r.range,
    default_amount: r.default_bid?.amount, default_period: r.default_bid?.period,
  }));
}

// 4. Own bids (also tests the fln:project_manage scope)
if (selfId) {
  const bids = await get("04-my-bids", "/api/projects/0.1/bids/", { bidders: [selfId], project_details: true, limit: 5 });
  console.log("\n[my-bids] result keys:", keys(bids?.result));
  const first = bids?.result?.bids?.[0];
  if (first) console.log("[my-bids] bid keys:", keys(first));
}

// 4b. Client data via List Projects by id (owner_info and client_engagement_details are listed only here in the docs)
if (projects.length) {
  const ids = projects.slice(0, 3).map((p) => p.id);
  const lp = await get("04b-projects-by-id", "/api/projects/0.1/projects/", {
    projects: ids, job_details: true, owner_info: true, client_engagement_details: true,
    user_details: true, user_country_details: true, user_status: true, user_display_info: true,
    user_employer_reputation: true, user_employer_reputation_extra: true, compact: true,
  });
  const asList = (x) => (Array.isArray(x) ? x : Object.values(x ?? {}));
  const lpProjects = asList(lp?.result?.projects);
  const lpUsers = lp?.result?.users ?? {};
  console.log("\n[by-id] ok:", !!lp, "| result keys:", keys(lp?.result), "| users entries:", Object.keys(lpUsers).length);
  const q = lpProjects[0];
  if (q) {
    const extra = Object.keys(q).filter((k) => !(k in projects[0]));
    console.log("[by-id] keys not present in search results:", extra.join(", ") || "none");
    console.log("[by-id] owner_info shape:", JSON.stringify(shape(q.owner_info, 3)));
    console.log("[by-id] client_engagement_details shape:", JSON.stringify(shape(q.client_engagement_details, 2)));
    console.log("[by-id] reputation.entire_history shape:", JSON.stringify(shape(q.owner_info?.reputation?.entire_history, 4)));
    console.log("[by-id] owner/client/employer-like project keys:", Object.keys(q).filter((k) => /owner|employer|client|buyer/i.test(k)).join(", ") || "none");
  }
  const ownerId = q?.owner_id ?? q?.owner_info?.id ?? Object.keys(lpUsers)[0];
  console.log("[by-id] owner id found:", ownerId !== undefined);
  if (lpUsers[Object.keys(lpUsers)[0]]) console.log("[by-id] user entry shape:", JSON.stringify(shape(lpUsers[Object.keys(lpUsers)[0]], 3)));
  if (ownerId !== undefined) {
    const u = await get("04c-owner-user", "/api/users/0.1/users/", {
      users: [ownerId], display_info: true, country_details: true, status: true,
      employer_reputation: true, location_details: true, compact: true,
    });
    const first = Object.values(u?.result?.users ?? u?.result ?? {})[0];
    console.log("[owner-user] ok:", !!u, "| shape:", JSON.stringify(shape(first, 3)));
  }
}

// 4d. Single-project fetch with user projections (the docs say user_details unlocks the full user projection set here)
if (projects[0]) {
  const sp = await get("04d-project-single", `/api/projects/0.1/projects/${projects[0].id}/`, {
    owner_info: true, user_details: true, user_display_info: true, user_country_details: true,
    user_employer_reputation_extra: true, compact: true,
  });
  const sr = sp?.result;
  const su = sr?.users ?? {};
  console.log("\n[single] ok:", !!sp, "| result keys:", keys(sr), "| users entries:", Object.keys(su).length);
  const sk = Object.keys(su)[0];
  if (sk) console.log("[single] user entry shape:", JSON.stringify(shape(su[sk], 3)));
  const proj = sr?.project ?? sr;
  console.log("[single] owner-like project keys:", Object.keys(proj ?? {}).filter((k) => /owner|employer|client|buyer/i.test(k)).join(", ") || "none");
}

// 5. Scope test for fln:project_manage that needs no user id: list bids by project id (200 = scope present, 403 = missing)
if (projects[0]) {
  const bp = await get("05-bids-by-project", "/api/projects/0.1/bids/", { projects: [projects[0].id], limit: 1 });
  console.log("\n[bids-by-project] ok:", !!bp, "| result keys:", keys(bp?.result));
}

// 6. Own projects (basic scope, no user id needed)
const mine = await get("06-my-projects", "/api/projects/0.1/self/", { role: "freelancer", status: "all", limit: 3 });
console.log("\n[my-projects] ok:", !!mine, "| shape:", JSON.stringify(shape(mine?.result, 2)));

// Summary table
console.log("\nendpoint              status   ms   RateLimit-Limit            Remaining  note");
for (const r of rows) {
  console.log(
    `${r.name.padEnd(21)} ${String(r.status).padEnd(8)} ${String(r.ms).padEnd(4)} ${String(r.limit).padEnd(26)} ${String(r.remaining).padEnd(10)} ${r.note ?? ""}`,
  );
}

// Optional watch mode: detection lag for newly posted projects
if (WATCH_MIN > 0) {
  console.log(`\n[watch] polling every 10s for ${WATCH_MIN} min. Lag = first seen - time_submitted.`);
  const seen = new Set(projects.map((p) => p.id));
  const end = Date.now() + WATCH_MIN * 60_000;
  let n = 0;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10_000));
    const w = await get("watch-last", "/api/projects/0.1/projects/active/", { limit: 20, compact: true, sort_field: "time_updated" });
    const last = rows[rows.length - 1];
    if (last.status === 429) { console.log("[watch] 429 rate limited, stopping"); break; }
    for (const p of w?.result?.projects ?? []) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const submitted = ts(p);
      console.log(`[watch] new project ${p.id} lag=${Math.round(Date.now() / 1000 - submitted)}s submitted=${submitted} updated=${p.time_updated} remaining=${last.remaining}`);
    }
    n++;
  }
  console.log(`[watch] done after ${n} polls`);
}
