import { sql } from "drizzle-orm";
import { bigint, boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";

/**
 * One row per Freelancer project, shared by every account (ingest once, fan out). Only what BidPilot displays, filters
 * and writes proposals from is kept: no raw API payload (PRD NFR-08). Rows are deleted after the retention period.
 */
export const projects = pgTable(
  "projects",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    freelancerProjectId: bigint("freelancer_project_id", { mode: "number" }).notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    type: text("type").notNull(),
    status: text("status"),
    currencyCode: text("currency_code").notNull(),
    /** USD per one unit of the project's currency. Null when Freelancer did not send one. */
    exchangeRate: numeric("exchange_rate", { precision: 16, scale: 6 }),
    budgetMin: numeric("budget_min", { precision: 14, scale: 2 }),
    budgetMax: numeric("budget_max", { precision: 14, scale: 2 }),
    /** [{ id, name }] for display, and the ids again as an array so the feed can filter with a GIN index. */
    skills: jsonb("skills").$type<{ id: number; name: string }[]>().notNull().default([]),
    skillIds: bigint("skill_ids", { mode: "number" }).array().notNull().default(sql`'{}'::bigint[]`),
    bidCount: integer("bid_count").notNull().default(0),
    bidAvg: numeric("bid_avg", { precision: 14, scale: 2 }),
    isLocal: boolean("is_local").notNull().default(false),
    isHireMe: boolean("is_hire_me").notNull().default(false),
    sellerKycRequired: boolean("seller_kyc_required").notNull().default(false),
    upgrades: jsonb("upgrades").$type<Record<string, boolean>>().notNull().default({}),
    /** The path after /projects/ on freelancer.com ("category/Project-Title"): the link, and how a missed project is looked up. Null for rows stored before it was captured. */
    seoUrl: text("seo_url"),
    /** The project's language as Freelancer reports it (lower-case code such as "en"). Null for older rows. */
    language: text("language"),
    /** Already older than the age limit when first seen (a cold start), so it is stored but never evaluated. */
    stale: boolean("stale").notNull().default(false),
    /** Seconds from posting to our first sight of it. Only set for projects posted while we were watching. */
    detectionLagSeconds: integer("detection_lag_seconds"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("projects_freelancer_id_uq").on(t.freelancerProjectId),
    index("projects_posted_idx").on(t.postedAt.desc(), t.id.desc()),
    index("projects_skill_ids_gin").using("gin", t.skillIds),
    index("projects_first_seen_idx").on(t.firstSeenAt),
    index("projects_seo_url_idx").on(t.seoUrl),
  ],
);

/** What the details call tells us about a project's client. Country, verification flags and ratings only. */
export const projectClientInfo = pgTable("project_client_info", {
  projectId: bigint("project_id", { mode: "number" })
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  countryCode: text("country_code"),
  countryName: text("country_name"),
  /** The client's city, shown beside the country flag. Location only, never a name. */
  city: text("city"),
  /** Freelancer username when returned with owner_info; used only for blacklist matching. */
  username: text("username"),
  paymentVerified: boolean("payment_verified").notNull().default(false),
  emailVerified: boolean("email_verified").notNull().default(false),
  depositMade: boolean("deposit_made").notNull().default(false),
  identityVerified: boolean("identity_verified").notNull().default(false),
  /** Null means unrated (no reviews). */
  ratingEntireHistory: numeric("rating_entire_history", { precision: 4, scale: 2 }),
  rating12Months: numeric("rating_12_months", { precision: 4, scale: 2 }),
  rating3Months: numeric("rating_3_months", { precision: 4, scale: 2 }),
  /** Employer review count for the entire-history window; null when Freelancer did not send one. */
  reviewCountEntireHistory: integer("review_count_entire_history"),
  /** Authoritative upgrade flags from `upgrade_details` (search results under-report `pf_only`). */
  upgrades: jsonb("upgrades").$type<Record<string, boolean>>().notNull().default({}),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
