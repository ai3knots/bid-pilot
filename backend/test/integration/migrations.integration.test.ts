import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/infra/db/migrate.js";
import { captureLogger } from "../helpers/captureLogger.js";
import { startInfra, type TestInfra } from "../helpers/containers.js";

let infra: TestInfra;
let pool: pg.Pool;
const logger = captureLogger().logger;

beforeAll(async () => {
  infra = await startInfra();
  pool = new pg.Pool({ connectionString: infra.env.DATABASE_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
  await infra.stop();
});

describe("migrations", () => {
  it("apply on an empty database and are idempotent (also when run concurrently)", async () => {
    await runMigrations(infra.env.DATABASE_URL, logger);
    await runMigrations(infra.env.DATABASE_URL, logger);
    await Promise.all([runMigrations(infra.env.DATABASE_URL, logger), runMigrations(infra.env.DATABASE_URL, logger)]);
    const { rows } = await pool.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1");
    expect(rows.map((r) => r.table_name)).toEqual(expect.arrayContaining(["users", "freelancer_accounts", "audit_log"]));
  });

  it("enforces case-insensitive unique emails", async () => {
    await pool.query("INSERT INTO users (email, password_hash) VALUES ('ops@example.com', 'x')");
    await expect(pool.query("INSERT INTO users (email, password_hash) VALUES ('OPS@Example.com', 'x')")).rejects.toMatchObject({ code: "23505" });
  });

  it("rejects values outside the allowed sets", async () => {
    await expect(pool.query("INSERT INTO users (email, password_hash, role) VALUES ('a@example.com', 'x', 'root')")).rejects.toMatchObject({ code: "23514" });
    const user = await pool.query<{ id: number }>("INSERT INTO users (email, password_hash) VALUES ('b@example.com', 'x') RETURNING id");
    const userId = user.rows[0]?.id;
    await expect(
      pool.query("INSERT INTO freelancer_accounts (user_id, freelancer_user_id, label, status) VALUES ($1, 1, 'main', 'weird')", [userId]),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      pool.query("INSERT INTO freelancer_accounts (user_id, freelancer_user_id, label, allowance_reset_day) VALUES ($1, 2, 'main', 31)", [userId]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps one row per Freelancer account and defaults new accounts to paused and assisted", async () => {
    const user = await pool.query<{ id: number }>("SELECT id FROM users WHERE email = 'b@example.com'");
    const userId = user.rows[0]?.id;
    await pool.query("INSERT INTO freelancer_accounts (user_id, freelancer_user_id, label) VALUES ($1, 100, 'one')", [userId]);
    await expect(pool.query("INSERT INTO freelancer_accounts (user_id, freelancer_user_id, label) VALUES ($1, 100, 'dup')", [userId])).rejects.toMatchObject({ code: "23505" });
    const row = await pool.query<{ status: string; execution_mode: string }>("SELECT status, execution_mode FROM freelancer_accounts WHERE freelancer_user_id = 100");
    expect(row.rows[0]).toEqual({ status: "paused", execution_mode: "assisted" });
  });
});
