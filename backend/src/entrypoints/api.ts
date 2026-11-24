import { buildApiRouter } from "../api.js";
import { createApp } from "../app.js";
import { ConfigError, loadEnv } from "../config/env.js";
import { createContainer } from "../container.js";
import { createShutdown } from "../infra/http/shutdown.js";

function main(): void {
  const env = loadEnv();
  const container = createContainer(env, "api");
  const { logger } = container;
  const app = createApp(container, buildApiRouter(container));

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV, bidsLive: env.BIDS_LIVE }, "api listening");
  });

  const shutdown = createShutdown({
    logger,
    lifecycle: container.lifecycle,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    server,
    closers: container.closers,
    // Open notification streams never end by themselves, and the server cannot close while one is open.
    onDrain: () => container.sse.closeAll(),
  });

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "unhandled rejection");
    void shutdown("unhandledRejection");
  });
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "uncaught exception");
    void shutdown("uncaughtException");
  });
}

try {
  main();
} catch (err: unknown) {
  // Config errors list variable names and rules only; they are safe to print.
  // eslint-disable-next-line no-console
  console.error(err instanceof ConfigError ? err.message : "api failed to start");
  process.exit(1);
}
