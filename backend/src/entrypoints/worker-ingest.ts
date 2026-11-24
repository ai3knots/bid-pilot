// The poller. Exactly one process polls at a time (a Redis lease); extra copies stand by.
//   node dist/entrypoints/worker-ingest.js           poll until stopped
//   node dist/entrypoints/worker-ingest.js --once    one poll, print the summary, exit
import { ConfigError, loadEnv } from "../config/env.js";
import { createContainer } from "../container.js";
import { createShutdown } from "../infra/http/shutdown.js";
import { LeaderLock } from "../infra/redis/leaderLock.js";
import { IngestRunner } from "../modules/ingest/index.js";

async function main(): Promise<void> {
  const env = loadEnv();
  // `bidding` lets a match schedule an autobid job. Nothing is sent unless an account has autobid on, and nothing
  // leaves BidPilot at all unless BIDS_LIVE is "true" (the gateway is then a recorder).
  const container = createContainer(env, "worker-ingest", { bidding: true });
  const { logger, services, ingestSettings } = container;

  if (process.argv.includes("--once")) {
    try {
      const summary = await services.ingest.pollOnce();
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    } finally {
      for (const closer of container.closers) await closer.close().catch(() => undefined);
    }
    return;
  }

  // The lease outlives a few missed renewals but not a dead process: a standby takes over within about a minute.
  const lock = new LeaderLock(container.redis, "ingest-poller", Math.max(ingestSettings.pollIntervalSeconds * 3_000, 45_000));
  const controller = new AbortController();
  const runner = new IngestRunner(services.ingest, lock, ingestSettings, logger);
  const running = runner.run(controller.signal);
  logger.info({ intervalSeconds: ingestSettings.pollIntervalSeconds, bidsLive: env.BIDS_LIVE }, "ingest worker started");

  const shutdown = createShutdown({
    logger,
    lifecycle: container.lifecycle,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    closers: [
      {
        name: "poller",
        close: async () => {
          controller.abort();
          await running;
        },
      },
      ...container.closers,
    ],
  });
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "unhandled rejection");
    void shutdown("unhandledRejection");
  });
  await running;
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err instanceof ConfigError ? err.message : "ingest worker failed");
  process.exit(1);
});
