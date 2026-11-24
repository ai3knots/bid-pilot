import { sql } from "drizzle-orm";
import { bigint, index, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

export const skillSets = pgTable(
  "skill_sets",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("skill_sets_account_name_uq").on(t.accountId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
    index("skill_sets_account_idx").on(t.accountId).where(sql`${t.deletedAt} is null`),
  ],
);

/** Members are Freelancer skill ids. No FK: a skill dropped by a profile sync must not silently delete set members. */
export const skillSetItems = pgTable(
  "skill_set_items",
  {
    skillSetId: bigint("skill_set_id", { mode: "number" })
      .notNull()
      .references(() => skillSets.id, { onDelete: "cascade" }),
    skillId: bigint("skill_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.skillSetId, t.skillId] })],
);
