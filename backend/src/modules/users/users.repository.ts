import { eq, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import type { UserRecord } from "./users.types.js";
import { users } from "./users.schema.js";

export class UsersRepository {
  async findByEmail(exec: Executor, email: string): Promise<UserRecord | null> {
    const [row] = await exec.select().from(users).where(sql`lower(${users.email}) = lower(${email})`).limit(1);
    return row ?? null;
  }

  async findById(exec: Executor, id: number): Promise<UserRecord | null> {
    const [row] = await exec.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async insert(exec: Executor, values: { email: string; passwordHash: string; role: "admin" | "operator" }): Promise<UserRecord> {
    const [row] = await exec.insert(users).values(values).returning();
    if (!row) throw new Error("insert returned no row");
    return row;
  }

  async setPasswordHash(exec: Executor, id: number, passwordHash: string): Promise<void> {
    await exec.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
}
