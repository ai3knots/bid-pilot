// Places exactly ONE real bid, then locks itself. Dry run unless --confirm is passed.
// Run: node --env-file=backend/.env backend/spikes/bid-once.mjs --project <id> --amount <n> --period <days> --file backend/spikes/proposal.txt [--confirm]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./fln.mjs";

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined; };
const confirm = process.argv.includes("--confirm");
const projectId = Number(arg("project"));
const amount = Number(arg("amount"));
const period = Number(arg("period"));
const file = arg("file");
if (!projectId || !amount || !period || !file) { console.error("usage: --project <id> --amount <n> --period <days> --file <path> [--confirm]"); process.exit(1); }

const here = dirname(fileURLToPath(import.meta.url));
const samples = join(here, "samples");
mkdirSync(samples, { recursive: true });
const lockPath = join(samples, "bid-once.lock.json");

// One-shot guard: refuse if a bid was placed (or may have been placed) already.
if (existsSync(lockPath)) {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  if (lock.state === "placed" || lock.state === "pending") {
    console.error(`Refusing: lock state is "${lock.state}" (project ${lock.projectId}). Check the account on freelancer.com before doing anything else.`);
    process.exit(1);
  }
}

const description = readFileSync(file, "utf8").trim();
const self = await api("GET", "/api/users/0.1/self/");
if (!self.ok) { console.error("self failed:", self.status, self.body?.error_code); process.exit(1); }
const bidderId = self.body.result.id;

// Already bid on this project?
const existing = await api("GET", "/api/projects/0.1/bids/", { params: { projects: [projectId], bidders: [bidderId], limit: 1 } });
if (existing.ok && existing.body?.result?.bids?.length) { console.error("Refusing: this account already has a bid on that project."); process.exit(1); }

const info = await api("GET", `/api/projects/0.1/projects/${projectId}/bidinfo/`);
if (!info.ok) { console.error("bidinfo failed:", info.status, info.body?.error_code, info.body?.message); process.exit(1); }
const { minimum_bid: min, maximum_bid: max } = info.body.result;
console.log(`bid limits for this project: ${min}-${max} | requested amount ${amount}, period ${period} days, proposal ${description.length} chars`);
if (amount < min || amount > max) { console.error("Refusing: amount is outside the allowed range."); process.exit(1); }
if (!confirm) { console.log("DRY RUN ONLY. Nothing was sent. Add --confirm to place the bid."); process.exit(0); }

const payload = { project_id: projectId, bidder_id: bidderId, amount, period, milestone_percentage: 100, description };
writeFileSync(lockPath, JSON.stringify({ state: "pending", projectId, at: new Date().toISOString() }));
let res;
try {
  res = await api("POST", "/api/projects/0.1/bids/", { json: payload });
} catch (e) {
  console.error("Network error after sending. The bid MAY have been placed. Lock left as pending; check freelancer.com.", e.message);
  process.exit(2);
}
writeFileSync(join(samples, "bid-once-response.json"), JSON.stringify(res.body, null, 2));
console.log(`\nPOST /bids -> HTTP ${res.status} in ${res.ms}ms | RateLimit-Limit: ${res.rateLimit} | remaining: ${res.remaining}`);
if (res.ok) {
  const r = res.body.result;
  writeFileSync(lockPath, JSON.stringify({ state: "placed", projectId, bidId: r?.id, at: new Date().toISOString() }));
  console.log("BID PLACED. bid id:", r?.id, "| amount:", r?.amount, "| period:", r?.period, "| time_submitted:", r?.time_submitted);
  console.log("response keys:", Object.keys(r ?? {}).sort().join(", "));
} else {
  writeFileSync(lockPath, JSON.stringify({ state: "failed", projectId, status: res.status, error_code: res.body?.error_code, at: new Date().toISOString() }));
  console.log("BID REJECTED. error_code:", res.body?.error_code, "| message:", res.body?.message);
}
