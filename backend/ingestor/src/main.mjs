// BidPilot dry-run ingestor.  Places NO bids.
//
//   npm start                      poll forever (Ctrl+C to stop)
//   npm run once                   one poll, then exit
//   node ... src/main.mjs --polls 5 --config path/to/config.json --db path/to.sqlite
//
// Environment: FLN_TOKEN (required, never printed), FLN_BASE (optional, default https://www.freelancer.com)
import { fileURLToPath } from "node:url";
import { DEFAULT_CONFIG_URL, loadConfig } from "./config.mjs";
import { DEFAULT_DB_URL, openStore } from "./db.mjs";
import { buildSkillContext } from "./filters.mjs";
import { FlnClient, FlnError } from "./flnClient.mjs";
import { pollOnce } from "./poller.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const verbose = args.includes("--verbose");
const value = (name) => { const i = args.indexOf(`--${name}`); return i > -1 ? args[i + 1] : undefined; };

const ts = () => new Date().toISOString();
const log = (line) => console.log(line);
const info = (msg) => console.log(`${ts()} ${msg}`);

let stopRequested = false;
let wake = null;
const sleep = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); wake = () => { clearTimeout(t); resolve(); }; });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopRequested = true; wake?.(); });

async function main() {
  const config = loadConfig(value("config") ?? DEFAULT_CONFIG_URL);
  const client = new FlnClient({ token: process.env.FLN_TOKEN, baseUrl: process.env.FLN_BASE || undefined });
  const store = openStore(value("db") ?? DEFAULT_DB_URL);
  const runStart = Math.floor(Date.now() / 1000);
  store.purgeOlderThanDays(config.retentionDays, runStart);

  // Account skills (needs the explicit `jobs` projection; the bare /self/ call returns jobs: null).
  const self = await client.get("/api/users/0.1/self/", { jobs: true });
  const accountSkills = (self.body?.result?.jobs ?? []).map((j) => ({ id: j.id, name: j.name }));
  const skillCtx = buildSkillContext(config, accountSkills);
  if (!skillCtx.includeIds.size) throw new Error("No skills to search for. Add skills to the Freelancer profile or set skills.includeIds in the config.");

  info("BidPilot ingestor v0.1 | DRY RUN: no bids are placed");
  info(`skills in search: ${skillCtx.includeIds.size} (${config.skills.source === "config" || config.skills.includeIds.length ? "from config" : "from account profile"}) | excluded ids: ${skillCtx.excludeIds.size}, names: ${skillCtx.excludeNames.size}`);
  info(`poll every ${config.pollIntervalSeconds}s | ignore projects older than ${config.maxProjectAgeSeconds}s | budget min fixed ${config.budget.minFixedUsd} USD, hourly ${config.budget.minHourlyUsd} USD`);
  info(`client rules: payment=${config.client.requirePaymentVerified} email=${config.client.requireEmailVerified} deposit=${config.client.requireDepositMade} identity=${config.client.requireIdentityVerified} minRating=${config.client.minRating ?? "off"}`);

  const maxPolls = flag("once") ? 1 : value("polls") ? Number(value("polls")) : Infinity;
  let polls = 0;
  let failures = 0;
  let fatal = null;

  while (!stopRequested && polls < maxPolls) {
    polls++;
    let delayMs = config.pollIntervalSeconds * 1000;
    try {
      const r = await pollOnce({ client, store, config, skillCtx, log, measureLag: polls > 1 });
      failures = 0;
      // Quiet by default: print a heartbeat when something new arrived, on the first poll, and every 20 polls.
      if (verbose || r.newCount > 0 || polls === 1 || polls % 20 === 0) info(`poll #${polls} ok | returned ${r.returned}, new ${r.newCount} (${r.wouldBid} would bid, ${r.skipped} skipped, ${r.stale} too old to bid) | rate-limit remaining ${r.remaining ?? "?"} | ${r.ms} ms`);
      if (r.remaining !== null && r.remaining < 50) {
        delayMs *= 4;
        info(`WARNING: rate-limit remaining is low (${r.remaining}); slowing down`);
      }
    } catch (e) {
      const err = e instanceof FlnError ? e : new FlnError(`unexpected error: ${e.message}`, { retryable: true });
      store.recordPoll({ at: Math.floor(Date.now() / 1000), ok: false, error: err.message });
      if (err.fatal) {
        fatal = err;
        info(`FATAL: ${err.message}. ${err.status === 401 ? "The token is invalid or expired." : "The token is missing a permission."} Stopping.`);
        break;
      }
      failures++;
      delayMs = err.status === 429 ? Math.max(60_000, delayMs) : Math.min(120_000, delayMs * 2 ** Math.min(failures, 4));
      info(`poll #${polls} FAILED: ${err.message} | retrying in ${Math.round(delayMs / 1000)}s`);
    }
    if (polls < maxPolls && !stopRequested) await sleep(delayMs);
  }

  const s = store.summarySince(runStart);
  info(`stopped after ${polls} poll(s) | this run: ${s.would_bid} would bid, ${s.skip} skipped, ${s.stale} too old to bid` +
    (s.lagCount ? ` | detection lag (seen minus posted, projects that appeared after the first poll): median ${s.lagP50}s, p95 ${s.lagP95}s over ${s.lagCount} projects` : ""));
  info(`database: ${value("db") ?? fileURLToPath(DEFAULT_DB_URL)}`);
  store.close();
  if (fatal) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`${ts()} ERROR: ${e.message}`);
  process.exitCode = 1;
});
