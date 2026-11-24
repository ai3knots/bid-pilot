import { defineConfig } from "drizzle-kit";

// Used only by `drizzle-kit generate` and `drizzle-kit check`, which read the schema and never connect.
// Migrations are applied by src/entrypoints/migrate.ts, never by `drizzle-kit push`.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/infra/db/schema.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
