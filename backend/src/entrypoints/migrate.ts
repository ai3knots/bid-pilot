import { ConfigError, loadMigrationEnv } from "../config/env.js";
import { runMigrations } from "../infra/db/migrate.js";
import { createLogger } from "../infra/logging/logger.js";

async function main(): Promise<void> {
  const env = loadMigrationEnv();
  const logger = createLogger({ level: env.LOG_LEVEL, service: "migrate", pretty: env.NODE_ENV === "development" });
  await runMigrations(env.DATABASE_URL, logger);
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    // Print the message only for config errors; a database error can echo connection details.
    // eslint-disable-next-line no-console
    console.error(err instanceof ConfigError ? err.message : "migration failed (see the log above)");
    process.exit(1);
  },
);
