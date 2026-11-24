// Housekeeping that must happen once, not once per worker: re-creating lost bid jobs, closing abandoned reservations and
// switching off autobid time limits that have passed. It is idempotent, and a Redis lease keeps a single copy active.
import { setTimeout as sleep } from "node:timers/promises";
import { ConfigError, loadEnv } from "../config/env.js";
import { createContainer } from "../container.js";
import { createShutdown } from "../infra/http/shutdown.js";
import { LeaderLock } from "../infra/redis/leaderLock.js";

const EVERY_MS = 60_000;

async function main(): Promise<void> {
  const env = loadEnv();
  const container = createContainer(env, "worker-ops", { bidding: true });
  const { logger, bidding } = container;
  if (!bidding) throw new Error("the ops worker needs the bidding services");

  const lock = new LeaderLock(container.redis, "ops", EVERY_MS * 3);
  const controller = new AbortController();
  const loop = (async () => {
    let held = false;
    try {
      while (!controller.signal.aborted) {
        if (await lock.acquireOrRenew()) {
          held = true;
          try {
            const result = await bidding.orchestrator.reconcile();
            if (result.enqueued || result.abandoned || result.expiredLimits) logger.info(result, "reconciled");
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
