// READ-ONLY. Prints one project's full brief.  Run: node --env-file=backend/.env backend/spikes/show-project.mjs <projectId>
import { api } from "./fln.mjs";

const id = Number(process.argv[2]);
if (!id) { console.error("usage: show-project.mjs <projectId>"); process.exit(1); }
const r = await api("GET", `/api/projects/0.1/projects/${id}/`, { params: { full_description: true, job_details: true, compact: true } });
if (!r.ok) { console.error("failed:", r.status, r.body?.error_code, r.body?.message); process.exit(1); }
const p = r.body.result;
console.log(`title: ${p.title}\ntype: ${p.type} | budget: ${p.budget?.minimum}-${p.budget?.maximum} ${p.currency?.code} | bids: ${p.bid_stats?.bid_count} | status: ${p.status}`);
console.log(`skills: ${(p.jobs ?? []).map((j) => j.name).join(", ")}\n`);
console.log(p.description);
