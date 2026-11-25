import { sql } from "drizzle-orm";
import { bigint, boolean, check, integer, jsonb, numeric, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import type { ExcludedKeyword } from "./filters.types.js";

/**
 * Project and client filters. Two sets per account (PRD FR-120): `bid` decides whether a project is eligible for
 * autobid at all, `ai` decides whether an eligible project gets an AI bid or a basic one.
 */
export const filterSets = pgTable(
  "filter_sets",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["bid", "ai"] }).notNull(),
    /** Empty means all countries (FR-090). ISO 3166 alpha-2, upper case. */
    includeCountries: text("include_countries").array().notNull().default(sql`'{}'::text[]`),
    excludeCountries: text("exclude_countries").array().notNull().default(sql`'{}'::text[]`),
    requirePaymentVerified: boolean("require_payment_verified").notNull().default(true),
    requireEmailVerified: boolean("require_email_verified").notNull().default(false),
    requireDepositMade: boolean("require_deposit_made").notNull().default(false),
    requireIdentityVerified: boolean("require_identity_verified").notNull().default(false),
    /** Null means no rating filter. The scale of Freelancer's `overall` rating is not verified. */
    minRating: numeric("min_rating", { precision: 4, scale: 2 }),
    ratingWindow: text("rating_window", { enum: ["entire_history", "last12months", "last3months"] }).notNull().default("entire_history"),
    /** A client with no reviews comes back as 0 and counts as unrated (FR-091). */
    allowUnratedClients: boolean("allow_unrated_clients").notNull().default(true),
    minFixedUsd: numeric("min_fixed_usd", { precision: 12, scale: 2 }).notNull().default("30"),
    minHourlyUsd: numeric("min_hourly_usd", { precision: 12, scale: 2 }).notNull().default("10"),
    minMatchingSkills: integer("min_matching_skills").notNull().default(1),
    minMatchRatio: numeric("min_match_ratio", { precision: 3, scale: 2 }).notNull().default("0"),
    /** Projects in these languages (lower-case codes) are skipped. */
    excludeLanguages: text("exclude_languages").array().notNull().default(sql`'{}'::text[]`),
    /** Projects priced in these currencies (upper-case codes) are skipped. */
    excludeCurrencies: text("exclude_currencies").array().notNull().default(sql`'{}'::text[]`),
    /** Projects whose title or description contain one of these are skipped. */
    excludedKeywords: jsonb("excluded_keywords").$type<ExcludedKeyword[]>().notNull().default(sql`'[]'::jsonb`),
    /** Freelancer usernames (lower-case) whose projects are always skipped when known. */
    blockedClientUsernames: text("blocked_client_usernames").array().notNull().default(sql`'{}'::text[]`),
    /** Minimum employer review count (entire history). 0 means no filter. */
    minClientReviews: integer("min_client_reviews").notNull().default(0),
    /** `ai` sets only: the setting groups taken from the `bid` set ("Use account settings"). */
    inheritFields: text("inherit_fields").array().notNull().default(sql`'{}'::text[]`),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("filter_sets_account_kind_uq").on(t.accountId, t.kind),
    check("filter_sets_kind_chk", sql`${t.kind} in ('bid', 'ai')`),
    check("filter_sets_window_chk", sql`${t.ratingWindow} in ('entire_history', 'last12months', 'last3months')`),
    check("filter_sets_budget_chk", sql`${t.minFixedUsd} >= 0 and ${t.minHourlyUsd} >= 0`),
    check("filter_sets_skills_chk", sql`${t.minMatchingSkills} >= 1 and ${t.minMatchRatio} between 0 and 1`),
    check("filter_sets_min_reviews_chk", sql`${t.minClientReviews} >= 0`),
  ],
);
