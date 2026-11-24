import type { Server } from "node:http";
import type { Lifecycle } from "../../shared/domain/lifecycle.js";
import type { Logger } from "../logging/logger.js";

export interface Closer {
  name: string;
  close(): Promise<void>;
}

export interface ShutdownOptions {
  logger: Logger;
  lifecycle: Lifecycle;
  timeoutMs: number;
  server?: Server;
  /** Run in order after the server stops accepting connections (queues first, then Redis, then the DB pool). */
  closers: Closer[];
  /**
   * Called the moment draining starts, before the server is asked to close. Long-lived responses (server-sent event
   * streams) must end here, because `server.close()` does not finish while a connection is still open.
   */
  onDrain?: () => void;
  /** Injected so tests do not terminate the test runner. */
  exit?: (code: number) => void;
}

/**
 * Graceful shutdown: flip readiness to 503, stop accepting connections and let in-flight requests finish, close
 * dependencies in order, exit 0. A second signal, or the time budget running out, forces exit 1.
 */
export function createShutdown(options: ShutdownOptions): (reason: string) => Promise<void> {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let started = false;

  return async function shutdown(reason: string): Promise<void> {
    if (started) {
      options.logger.warn({ reason }, "second shutdown signal, forcing exit");
      exit(1);
      return;
    }
    started = true;
    options.lifecycle.draining = true;
    options.logger.info({ reason }, "shutting down");
    try {
      options.onDrain?.();
    } catch (err) {
      options.logger.error({ err }, "error in the drain hook");
    }

    const timer = setTimeout(() => {
      options.logger.error({ timeoutMs: options.timeoutMs }, "shutdown timed out, forcing exit");
      exit(1);
    }, options.timeoutMs);
    timer.unref();

    let failed = false;
    try {
      if (options.server) {
        const server = options.server;
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeIdleConnections();
        });
      }
    } catch (err) {
      failed = true;
      options.logger.error({ err }, "error while closing the HTTP server");
    }

    for (const closer of options.closers) {
      try {
        await closer.close();
        options.logger.info({ closer: closer.name }, "closed");
      } catch (err) {
        failed = true;
        options.logger.error({ err, closer: closer.name }, "error while closing");
      }
    }

    clearTimeout(timer);
    exit(failed ? 1 : 0);
  };
}
