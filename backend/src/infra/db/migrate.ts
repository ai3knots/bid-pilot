import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import type { Logger } from "../logging/logger.js";

// src/infra/db -> backend/drizzle, and dist/infra/db -> /app/drizzle (the image copies drizzle/ next to dist/).
const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../drizzle", import.meta.url));
// Arbitrary constant: concurrent migrators (two containers starting together) queue on this advisory lock.
const MIGRATION_LOCK_ID = 727_274;

/**
 * Applies pending migrations. Safe to run repeatedly and concurrently: applied migrations are skipped and an
 * advisory lock serialises runs. This is the only way migrations reach a database (never `drizzle-kit push`).
 */
export async function runMigrations(databaseUrl: string, logger: Logger): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10_000, application_name: "bidpilot-migrate" });
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    logger.info("applying migrations");
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
    logger.info("migrations up to date");
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    } finally {
      client.release();
      await pool.end();
    }
  }
}
