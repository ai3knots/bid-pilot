import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { loadEnv, type Env } from "../../src/config/env.js";

const run = promisify(execFile);

export interface TestInfra {
  postgres: StartedPostgreSqlContainer;
  redis: StartedRedisContainer;
  env: Env;
  /** Freezes a container (simulates an outage without changing its address). */
  pause(which: "postgres" | "redis"): Promise<void>;
  unpause(which: "postgres" | "redis"): Promise<void>;
  stop(): Promise<void>;
}

/** Starts real PostgreSQL 17 and Redis 7. Needs Docker. Credentials are throwaway and live only in the test run. */
export async function startInfra(): Promise<TestInfra> {
  const [postgres, redis] = await Promise.all([new PostgreSqlContainer("postgres:17").start(), new RedisContainer("redis:7").start()]);
  const env = loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: postgres.getConnectionUri(),
    REDIS_URL: redis.getConnectionUrl(),
    DB_POOL_MAX: "3",
    // A throwaway key: it exists only for this test run.
    TOKEN_ENC_KEY: randomBytes(32).toString("base64"),
  });
  const id = (which: "postgres" | "redis") => (which === "postgres" ? postgres.getId() : redis.getId());
  return {
    postgres,
    redis,
    env,
    pause: async (which) => void (await run("docker", ["pause", id(which)])),
    unpause: async (which) => void (await run("docker", ["unpause", id(which)])),
    stop: async () => void (await Promise.all([postgres.stop(), redis.stop()])),
  };
}
