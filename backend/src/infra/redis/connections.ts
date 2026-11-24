import { Redis } from "ioredis";
import type { Logger } from "../logging/logger.js";

export interface RedisOptions {
  url: string;
  name: string;
  logger: Logger;
  /** BullMQ workers require `null` so blocking commands are never aborted. */
  forWorkers?: boolean;
}

/**
 * The connection string may carry a password, so it is never logged. Errors are logged by code and message only.
 */
export function createRedis(options: RedisOptions): Redis {
  const client = new Redis(options.url, {
    connectionName: options.name,
    maxRetriesPerRequest: options.forWorkers ? null : 2,
    enableReadyCheck: true,
    retryStrategy: (attempt) => Math.min(attempt * 200, 3_000),
  });
  client.on("error", (err: Error & { code?: string }) => {
    options.logger.warn({ redis: options.name, code: err.code, msg: err.message }, "redis connection error");
  });
  return client;
}
