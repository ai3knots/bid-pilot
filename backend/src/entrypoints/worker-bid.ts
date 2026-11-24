// Runs the bid queue: delayed jobs become bids, or recorded simulations while BIDS_LIVE is off.
import { ConfigError, loadEnv } from "../config/env.js";
import { createContainer } from "../container.js";
import { createShutdown } from "../infra/http/shutdown.js";

function main(): void {
  const env = loadEnv();
  const container = createContainer(env, "worker-bid", { bidding: true });
  const { logger, bidding } = container;
  if (!bidding) throw new Error("the bid worker needs the bidding services");

  const worker = bidding.queue.startWorker((job) => bidding.orchestrator.process(job), logger);
  // "live" is the one fact an operator must never have to guess.
  logger.info({ bidsLive: env.BIDS_LIVE, gateway: env.BIDS_LIVE ? "live" : "recording only (nothing is sent to Freelancer)" }, "bid worker started");

  const shutdown = createShutdown({
    logger,
    lifecycle: container.lifecycle,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    // Stop taking jobs first; BullMQ lets the job in flight finish before close() resolves.
    closers: [{ name: "bid-worker", close: () => worker.close() }, ...container.closers],
  });
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "unhandled rejection");
    void shutdown("unhandledRejection");
  });
}

try {
  main();
} catch (err: unknown) {
  // eslint-disable-next-line no-console
  console.error(err instanceof ConfigError ? err.message : "bid worker failed");
  process.exit(1);
}
