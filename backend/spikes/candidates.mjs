// READ-ONLY. Lists fresh projects that fit this account's skills so one can be chosen for a test bid.
// Run: node --env-file=backend/.env backend/spikes/candidates.mjs
import { api } from "./fln.mjs";

const self = await api("GET", "/api/users/0.1/self/");
if (!self.ok) { console.error("self failed:", self.status, self.body?.error_code); process.exit(1); }
let jobs = self.body.result.jobs;
console.log("self.jobs in bare call:", Array.isArray(jobs) ? `array(${jobs.length})` : String(jobs));
if (!jobs?.length) {
  const withJobs = await api("GET", "/api/users/0.1/self/", { params: { jobs: true } });
  console.log("self with jobs projection:", withJobs.status, withJobs.body?.error_code ?? "");
  jobs = withJobs.body?.result?.jobs;
}
if (!jobs?.length) {
  const pub = await api("GET", `/api/users/0.1/users/${self.body.result.id}/`, { params: { jobs: true } });
  console.log("public user lookup with jobs:", pub.status, pub.body?.error_code ?? "");
  jobs = pub.body?.result?.jobs;
}
const skills = (jobs ?? []).map((j) => ({ id: j.id, name: j.name }));
const skillIds = new Set(skills.map((s) => s.id));
console.log(`Account skills (${skills.length}):`, skills.map((s) => s.name).join(", ") || "none");
if (!skills.length) process.exit(0);

const search = await api("GET", "/api/projects/0.1/projects/active/", {
  params: { jobs: [...skillIds], limit: 40, compact: true, sort_field: "time_updated", job_details: true, full_description: true },
});
if (!search.ok) { console.error("search failed:", search.status, search.body?.error_code); process.exit(1); }
const now = Date.now() / 1000;

// Diagnostic: how many projects fail each condition
{
  const all = search.body.result.projects ?? [];
  const tests = {
    "status!=active": (p) => p.status !== "active", "type!=fixed": (p) => p.type !== "fixed", local: (p) => p.local,
    hireme: (p) => p.hireme, nonpublic: (p) => p.nonpublic || p.upgrades?.nonpublic, NDA: (p) => p.upgrades?.NDA,
    sealed: (p) => p.upgrades?.sealed, qualified: (p) => p.upgrades?.qualified, pf_only: (p) => p.upgrades?.pf_only,
    enterprise: (p) => p.upgrades?.enterprise, premium: (p) => p.upgrades?.premium,
    buyer_kyc: (p) => p.is_buyer_kyc_required, seller_kyc: (p) => p.is_seller_kyc_required,
    pool_ids: (p) => p.pool_ids?.length, enterprise_ids: (p) => p.enterprise_ids?.length, group_ids: (p) => p.group_ids?.length,
  };
  console.log(`filter diagnostic over ${all.length} projects:`, JSON.stringify(Object.fromEntries(Object.entries(tests).map(([k, f]) => [k, all.filter((p) => f(p)).length]))));
}

const biddable = (search.body.result.projects ?? []).filter((p) => {
  const u = p.upgrades ?? {};
  return p.status === "active" && p.type === "fixed" && !p.local && !p.hireme && !p.nonpublic &&
    !u.NDA && !u.sealed && !u.qualified && !u.pf_only && !u.nonpublic && !u.enterprise && !u.premium &&
    !p.is_buyer_kyc_required && !p.is_seller_kyc_required &&
    !(p.enterprise_ids?.length) && !(p.group_ids?.length); // pool_ids is set on every project, so it is not a restriction
});

// Rank first (all required skills covered by the account, then newest), then fetch client details for the top 15 only.
biddable.sort((a, b) => {
  const ca = (a.jobs ?? []).every((j) => skillIds.has(j.id));
  const cb = (b.jobs ?? []).every((j) => skillIds.has(j.id));
  return Number(cb) - Number(ca) || b.time_submitted - a.time_submitted;
});
console.log("projects with all required skills covered:", biddable.filter((p) => (p.jobs ?? []).every((j) => skillIds.has(j.id))).length);

// One batched call for client details
const ids = biddable.slice(0, 15).map((p) => p.id);
const det = ids.length ? await api("GET", "/api/projects/0.1/projects/", { params: { projects: ids, owner_info: true, compact: true } }) : null;
const owners = new Map();
const dl = det?.body?.result?.projects;
for (const q of Array.isArray(dl) ? dl : Object.values(dl ?? {})) owners.set(q.id, q.owner_info);

const rows = biddable.slice(0, 15).map((p) => {
  const names = (p.jobs ?? []).map((j) => j.name);
  const covered = (p.jobs ?? []).every((j) => skillIds.has(j.id));
  const o = owners.get(p.id);
  return { p, names, covered, o };
});
// Prefer: all project skills covered by the account, then newest.
rows.sort((a, b) => Number(b.covered) - Number(a.covered) || b.p.time_submitted - a.p.time_submitted);

console.log(`\n${biddable.length} biddable-looking fixed projects out of ${search.body.result.projects?.length ?? 0} returned. Top ${Math.min(rows.length, 8)}:\n`);
for (const { p, names, covered, o } of rows.slice(0, 8)) {
  console.log("=".repeat(70));
  console.log(`id ${p.id} | ${Math.round(now - p.time_submitted)}s old | ${p.budget.minimum}-${p.budget.maximum} ${p.currency?.code} | bids so far: ${p.bid_stats?.bid_count ?? 0}`);
  console.log(`title: ${p.title}`);
  console.log(`skills: ${names.join(", ")} | all covered by account: ${covered}`);
  if (o) console.log(`client: ${o.country?.name ?? "?"} | payment_verified=${o.status?.payment_verified} deposit_made=${o.status?.deposit_made} email_verified=${o.status?.email_verified} identity_verified=${o.status?.identity_verified}`);
  console.log(`description: ${(p.description ?? p.preview_description ?? "").replace(/\s+/g, " ").slice(0, 700)}`);
}
console.log(`\nrate limit remaining: search=${search.remaining}`);
