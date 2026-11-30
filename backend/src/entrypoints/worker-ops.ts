// Housekeeping that must happen once, not once per worker: re-creating lost bid jobs, closing abandoned reservations and
// switching off autobid time limits that have passed. It is idempotent, and a Redis lease keeps a single copy active.
import { setTimeout as sleep } from "node:timers/promises";
import { ConfigError, loadEnv } from "../config/env.js";
import { createContainer } from "../container.js";
import { createShutdown } from "../infra/http/shutdown.js";
import { LeaderLock } from "../infra/redis/leaderLock.js";

const EVERY_MS = 60_000;
/** Bids placed by hand on freelancer.com are read back this often (one list call per account). */
const IMPORT_EVERY_MS = 5 * 60_000;
/** Old bids and audit entries are purged hourly according to BIDS_RETENTION_DAYS / AUDIT_RETENTION_DAYS. */
const PURGE_EVERY_MS = 60 * 60_000;
/** What Freelancer says about each account (bids left on the plan, limited, sanctions) is read this often: one `self` call per account. */
const STANDING_EVERY_MS = 15 * 60_000;

async function main(): Promise<void> {
  const env = loadEnv();
  const container = createContainer(env, "worker-ops", { bidding: true });
  const { logger, bidding } = container;
  if (!bidding) throw new Error("the ops worker needs the bidding services");

  const lock = new LeaderLock(container.redis, "ops", EVERY_MS * 3);
  const controller = new AbortController();
  const loop = (async () => {
    let held = false;
    let lastImport = 0;
    let lastPurge = 0;
    let lastStanding = 0;
    try {
      while (!controller.signal.aborted) {
        if (await lock.acquireOrRenew()) {
          held = true;
          try {
            // Schedules first, so an account a schedule has just switched on has its waiting projects picked up in the same pass.
            const schedules = await bidding.orchestrator.runSchedules();
            if (schedules.started || schedules.skipped || schedules.startedElsewhere) logger.info(schedules, "schedules run");
            const result = await bidding.orchestrator.reconcile();
            if (result.enqueued || result.abandoned || result.expiredLimits) logger.info(result, "reconciled");
            if (Date.now() - lastImport >= IMPORT_EVERY_MS) {
              lastImport = Date.now();
              const imported = await container.services.externalBids.importAll();
              if (imported.imported || imported.failed || imported.vanished) logger.info(imported, "external bids imported");
            }
            if (Date.now() - lastStanding >= STANDING_EVERY_MS) {
              lastStanding = Date.now();
              const standing = await container.services.accounts.syncAllStandings();
              if (standing.failed) logger.warn(standing, "could not read some accounts' standing from Freelancer");
            }
            if (Date.now() - lastPurge >= PURGE_EVERY_MS) {
              lastPurge = Date.now();
              const [purgedBids, purgedAudit] = await Promise.all([
                container.services.bids.purge(env.BIDS_RETENTION_DAYS),
                container.services.audit.purge(env.AUDIT_RETENTION_DAYS),
              ]);
              if (purgedBids || purgedAudit) logger.info({ purgedBids, purgedAudit }, "retention cleanup removed old rows");
            }
          } catch (err) {
            logger.error({ err }, "reconcile failed");
          }
        }
        await sleep(EVERY_MS, undefined, { signal: controller.signal }).catch(() => undefined);
      }
    } finally {
      if (held) await lock.release().catch(() => undefined);
    }
  })();
  logger.info("ops worker started");

  const shutdown = createShutdown({
    logger,
    lifecycle: container.lifecycle,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    closers: [
      {
        name: "ops-loop",
        close: async () => {
          controller.abort();
          await loop;
        },
      },
      ...container.closers,
    ],
  });
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  await loop;
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err instanceof ConfigError ? err.message : "ops worker failed");
  process.exit(1);
});
