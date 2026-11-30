import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { users } from "../users/users.schema.js";

/**
 * A Freelancer.com account that BidPilot bids from. Settings (skills, templates, filters, autobid) belong to the
 * account, not to the human user, because the agency's accounts have different skills. Tokens live in a separate
 * table (account_tokens) so they are never selected by accident.
 */
export const freelancerAccounts = pgTable(
  "freelancer_accounts",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** Freelancer's own user id; Freelancer ids are far below 2^53, so `number` is safe. */
    freelancerUserId: bigint("freelancer_user_id", { mode: "number" }).notNull().unique(),
    label: text("label").notNull(),
    status: text("status", { enum: ["active", "paused", "token_expired", "restricted"] }).notNull().default("paused"),
    executionMode: text("execution_mode", { enum: ["assisted", "auto"] }).notNull().default("assisted"),
    /** Monthly bid allowance of the account's Freelancer plan. Reading it through the API is not verified. */
    bidAllowancePerMonth: integer("bid_allowance_per_month"),
    /** Day of month (1-28) on which the allowance resets; the real reset rule is not in the docs. */
    allowanceResetDay: integer("allowance_reset_day").notNull().default(1),
    pausedReason: text("paused_reason"),
    /** PRD FR-012: whether projects with excluded skills still appear (in red) on the search page. */
    showExcludedSkillsInSearch: boolean("show_excluded_skills_in_search").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index("freelancer_accounts_user_idx").on(t.userId),
    check("freelancer_accounts_status_chk", sql`${t.status} in ('active', 'paused', 'token_expired', 'restricted')`),
    check("freelancer_accounts_mode_chk", sql`${t.executionMode} in ('assisted', 'auto')`),
    check("freelancer_accounts_reset_day_chk", sql`${t.allowanceResetDay} between 1 and 28`),
  ],
);

/**
 * What Freelancer itself says about an account's standing, read from `GET /users/0.1/self/` every quarter of an hour: the bids
 * the plan has left, the plan's bid limit, whether the account is limited, and how many sanctions it lists. One row per
 * account, replaced on each read. Only these figures are kept: no balances, no personal data.
 */
export const accountStanding = pgTable("account_standing", {
  accountId: bigint("account_id", { mode: "number" })
    .primaryKey()
    .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
  bidsRemaining: integer("bids_remaining"),
  bidLimit: integer("bid_limit"),
  membership: text("membership"),
  limitedAccount: boolean("limited_account"),
  sanctions: integer("sanctions"),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
});
