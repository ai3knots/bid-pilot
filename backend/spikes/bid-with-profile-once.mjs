// ONE real bid on production, to find out whether Freelancer accepts `profile_id` when a bid is created and keeps the link.
// Run it yourself, with your own token; BidPilot's own code never sends it from here.
//
//   Dry run (sends nothing, makes read-only calls only; always do this first):
//     node --env-file=backend/.env backend/spikes/bid-with-profile-once.mjs <projectId> <profileId> --text-file <proposal.txt>
//   The real bid (places exactly one, then locks itself):
//     node --env-file=backend/.env backend/spikes/bid-with-profile-once.mjs <projectId> <profileId> --text-file <proposal.txt> --confirm-real-bid
//
// <profileId> is the sub-profile's Freelancer id (for example 14152), not BidPilot's row id. The proposal is a real message to a
// real client: write it as you would for any bid. The amount and period are Freelancer's own suggestion for the project.
// What it prints: statuses, ids, the profile's short name, and API error codes/messages. Never the token, never the proposal.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./fln.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const LOCK = path.join(here, "samples", "bid-with-profile.lock.json"); // samples/ is git-ignored

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [projectArg, profileArg] = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--text-file"));
const projectId = Number(projectArg);
const profileId = Number(profileArg);
const textFile = value("--text-file");
const confirmed = flag("--confirm-real-bid");

const stop = (msg) => {
  console.error(`STOP: ${msg}`);
  process.exit(1);
};
const clean = (v, n = 200) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, "?").slice(0, n) : null);
const apiError = (r) => `HTTP ${r.status}  error_code=${clean(r.body?.error_code)}  message=${clean(r.body?.message)}`;

if (!Number.isInteger(projectId) || projectId <= 0 || !Number.isInteger(profileId) || profileId <= 0 || !textFile) {
  stop("usage: <projectId> <profileId> --text-file <proposal.txt> [--confirm-real-bid]");
}
if (confirmed && fs.existsSync(LOCK)) stop(`a bid was already attempted (${LOCK}). This script places one bid only; delete the lock file yourself if you really mean to run it again.`);

if (!fs.existsSync(textFile)) stop(`the proposal file ${JSON.stringify(textFile)} does not exist (looked in ${process.cwd()}). Give the path to a text file with your proposal.`);
const text = fs.readFileSync(textFile, "utf8").trim();
const words = text.split(/\s+/).filter(Boolean).length;
if (words < 40 || text.length > 3000) stop(`the proposal has ${words} words; write a real proposal of 40 words or more (and under 3000 characters).`);
if (/\{\{|\}\}/.test(text)) stop("the proposal still has a {{placeholder}}.");

console.log(`Mode: ${confirmed ? "REAL BID (will be placed if every check passes)" : "dry run (nothing will be sent)"}`);

// 1. Who is bidding.
const self = await api("GET", "/api/users/0.1/self/");
if (self.status !== 200 || typeof self.body?.result?.id !== "number") stop(`could not read the account: ${apiError(self)}`);
const bidderId = self.body.result.id;
console.log(`Bidder: user ${bidderId}`);

// 2. The profile exists, is a live sub-profile, and shares skills with the project.
const profiles = await api("GET", "/api/users/0.1/profiles/", { params: { user_id: bidderId } });
const mine = profiles.body?.result?.profiles;
if (profiles.status !== 200 || !Array.isArray(mine)) stop(`could not read the profiles: ${apiError(profiles)}`);
const profile = mine.find((p) => p.id === profileId);
if (!profile) stop(`profile ${profileId} is not one of this account's profiles (${mine.map((p) => p.id).join(", ")}).`);
if (profile.is_default) stop("that is the default (general) profile; pick a sub-profile.");
if (String(profile.status).toLowerCase() !== "active") stop(`the profile's status is ${JSON.stringify(profile.status)}, not active.`);
console.log(`Profile: ${profileId} "${clean(profile.profile_name, 40)}" (active, ${profile.skill_ids?.length ?? 0} skills)`);

// 3. The project is open, fixed, ordinary, and not already bid on.
const proj = await api("GET", "/api/projects/0.1/projects/", { params: { projects: [projectId], upgrade_details: true, compact: true } });
const project = proj.body?.result?.projects?.[0];
if (proj.status !== 200 || !project) stop(`could not read project ${projectId}: ${apiError(proj)}`);
if (project.status !== "active") stop(`the project's status is ${JSON.stringify(project.status)}, not active.`);
if (project.type !== "fixed") stop(`the project is ${JSON.stringify(project.type)}; hourly bids are unverified, use a fixed-price project.`);
for (const k of ["NDA", "sealed", "nonpublic", "qualified", "pf_only"]) if (project.upgrades?.[k]) stop(`the project has the ${k} upgrade.`);
if (project.owner_id === bidderId) stop("that is your own project.");
const overlap = Array.isArray(project.jobs) ? project.jobs.filter((j) => profile.skill_ids?.includes(j.id)).length : null;
console.log(`Project: ${projectId} "${clean(project.title, 80)}"  ${project.currency?.code}  ${project.budget?.minimum}-${project.budget?.maximum}  bids so far: ${project.bid_stats?.bid_count ?? "?"}`);
console.log(overlap === null ? "Skills shared between the project and the profile: not shown by this call (the details call may omit them)" : `Skills shared between the project and the profile: ${overlap}${overlap ? "" : "  (none: the link would not follow BidPilot's own rule)"}`);

const existing = await api("GET", "/api/projects/0.1/bids/", { params: { projects: [projectId], bidders: [bidderId], limit: 1 } });
if (existing.status === 200 && existing.body?.result?.bids?.length) stop("this account already has a bid on the project.");

// 4. Freelancer's own range and suggestion.
const info = await api("GET", `/api/projects/0.1/projects/${projectId}/bidinfo/`);
const range = info.body?.result;
if (info.status !== 200 || typeof range?.minimum_bid !== "number") stop(`could not read the bid range: ${apiError(info)}`);
const amount = range.default_bid?.amount ?? range.minimum_bid;
const period = range.default_bid?.period ?? 7;
if (amount < range.minimum_bid || amount > range.maximum_bid) stop(`the suggested amount ${amount} is outside ${range.minimum_bid}-${range.maximum_bid}.`);
console.log(`Bid: ${amount} ${project.currency?.code} in ${period} days (range ${range.minimum_bid}-${range.maximum_bid}), proposal ${words} words, profile_id ${profileId}`);

if (!confirmed) {
  console.log("\nDry run complete: every check passed and nothing was sent. Add --confirm-real-bid to place this one bid.");
  process.exit(0);
}

// 5. The one real bid. The lock is written first, so an interrupted run can never send a second one.
fs.mkdirSync(path.dirname(LOCK), { recursive: true });
fs.writeFileSync(LOCK, JSON.stringify({ at: new Date().toISOString(), projectId, profileId, bidderId }, null, 2), { flag: "wx" });
const created = await api("POST", "/api/projects/0.1/bids/", {
  json: { project_id: projectId, bidder_id: bidderId, amount, period, milestone_percentage: 100, description: text, profile_id: profileId },
});
if (created.status < 200 || created.status >= 300) {
  console.log(`\nRESULT: Freelancer refused the bid: ${apiError(created)}`);
  console.log("Nothing was placed. If the message names profile_id, that is the answer: the field is not accepted this way.");
  process.exit(2);
}
const bidId = created.body?.result?.id;
console.log(`\nRESULT: bid placed. id ${bidId}. profile_id in the create response: ${JSON.stringify(created.body?.result?.profile_id ?? null)}`);

// 6. Read it back: did Freelancer keep the link?
const back = await api("GET", "/api/projects/0.1/bids/", { params: { bids: [bidId] } });
const stored = back.body?.result?.bids?.[0];
if (!stored) {
  console.log("Could not read the bid back; check it on freelancer.com.");
} else {
  const same = stored.profile_id === profileId;
  console.log(`profile_id on the stored bid: ${JSON.stringify(stored.profile_id ?? null)}  ->  ${same ? "ACCEPTED AND LINKED: profile_id works on bid creation" : "NOT LINKED: the bid was created but Freelancer did not keep profile_id"}`);
}
console.log("To withdraw the bid, retract it on freelancer.com.");
