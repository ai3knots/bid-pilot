import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/** Prompt and profile data sent to an LLM to write a bid (PRD FR-050 to FR-055). */
export const aiTemplates = pgTable(
  "ai_templates",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    wordCount: integer("word_count").notNull(),
    content: text("content").notNull(),
    /** Entered in their own field, not in `content`, for better generation (FR-053). */
    portfolioLinks: text("portfolio_links").array().notNull().default(sql`'{}'::text[]`),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("ai_templates_account_idx").on(t.accountId).where(sql`${t.deletedAt} is null`),
    check("ai_templates_word_count_chk", sql`${t.wordCount} between 20 and 1000`),
  ],
);

export const aiTemplateSkills = pgTable(
  "ai_template_skills",
  {
    aiTemplateId: bigint("ai_template_id", { mode: "number" })
      .notNull()
      .references(() => aiTemplates.id, { onDelete: "cascade" }),
    skillId: bigint("skill_id", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.aiTemplateId, t.skillId] }), index("ai_template_skills_skill_idx").on(t.skillId)],
);
