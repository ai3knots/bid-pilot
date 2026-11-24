import { sql } from "drizzle-orm";
import { bigint, boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/** A proposal paragraph slot (Greeting, Introduction, ...). `priority` 1 is paragraph 1 (PRD FR-033). */
export const templateCategories = pgTable(
  "template_categories",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    priority: integer("priority").notNull(),
    includeInEveryBid: boolean("include_in_every_bid").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("template_categories_account_name_uq").on(t.accountId, sql`lower(${t.name})`),
    index("template_categories_account_priority_idx").on(t.accountId, t.priority),
  ],
);

/** Reusable proposal text for one category. Soft-deleted so history that references it stays explainable. */
export const templates = pgTable(
  "templates",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    categoryId: bigint("category_id", { mode: "number" })
      .notNull()
      .references(() => templateCategories.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("templates_category_idx").on(t.categoryId).where(sql`${t.deletedAt} is null`),
    index("templates_account_idx").on(t.accountId).where(sql`${t.deletedAt} is null`),
  ],
);

export const templateSkills = pgTable(
  "template_skills",
  {
    templateId: bigint("template_id", { mode: "number" })
      .notNull()
      .references(() => templates.id, { onDelete: "cascade" }),
    skillId: bigint("skill_id", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.templateId, t.skillId] }), index("template_skills_skill_idx").on(t.skillId)],
);
