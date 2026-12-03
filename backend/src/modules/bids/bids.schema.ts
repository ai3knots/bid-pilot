import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import { aiTemplates } from "../ai-templates/aiTemplates.schema.js";
import { projects } from "../projects/projects.schema.js";

/**
 * Every bid BidPilot places or simulates. One bid per account and project (ADR-05), enforced by the database, so a
 * retry, a redelivered job or a manual-plus-auto race cannot bid twice. This is history (My Projects), so it must
 * outlive the short project retention: the project link is set to null when the project row is purged, and what
 * My Projects shows is copied here when the bid is made (PRD FR-150, FR-152).
 */
export const bids = pgTable(
  "bids",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    projectId: bigint("project_id", { mode: "number" }).references(() => projects.id, { onDelete: "set null" }),
    freelancerProjectId: bigint("freelancer_project_id", { mode: "number" }).notNull(),
    /** The project as it was when we bid. */
    projectTitle: text("project_title").notNull(),
    projectPostedAt: timestamp("project_posted_at", { withTimezone: true }).notNull(),
    currencyCode: text("currency_code").notNull(),
    budgetMin: numeric("budget_min", { precision: 14, scale: 2 }),
    budgetMax: numeric("budget_max", { precision: 14, scale: 2 }),
    /** Average bid and bid count at the moment we bid (Freelancer does not keep these for us). */
    avgBidAtBid: numeric("avg_bid_at_bid", { precision: 14, scale: 2 }),
    bidCountAtBid: integer("bid_count_at_bid"),
    /**
     * More of the project as it was when we bid, copied here because project rows are purged after a few days and My
     * Projects must keep showing them. All null for bids made before these were captured.
     */
    projectType: text("project_type"),
    /** The start of the project's description (cleaned, 240 characters), for the history row. */
    projectSummary: text("project_summary"),
    projectSkills: jsonb("project_skills").$type<{ id: number; name: string }[]>(),
    /** Path after /projects/ on freelancer.com at bid time, so history keeps a working link after the project row is purged. */
    projectSeoUrl: text("project_seo_url"),
    clientCountry: text("client_country"),
    clientCity: text("client_city"),
    clientRating: numeric("client_rating", { precision: 4, scale: 2 }),
    /** Employer review count (entire history) at bid time; null when Freelancer did not send one. */
    clientReviewCount: integer("client_review_count"),
    /**
     * A sealed bid (Freelancer hides its amount from other bidders). Reserved as what the account's `bid_settings.sealed_bids` asked
     * for; once the bid really went out it becomes what Freelancer confirmed (the seal call answered 200), and the bid import keeps
     * it equal to the `sealed` flag on Freelancer's own list. A simulated bid keeps what was asked for. For imported bids it is what Freelancer says.
     */
    sealed: boolean("sealed").notNull().default(false),
    /**
     * The Freelancer profile the bid was linked to (see the profiles module) and its name then. Kept by value, with no foreign
     * key, so a profile removed or renamed on Freelancer never changes history. Null: no profile covers the project.
     */
    freelancerProfileId: bigint("freelancer_profile_id", { mode: "number" }),
    profileName: text("profile_name"),
    /** The bid's origin. Freelancer's own bid object has no such field, so we record it (PRD FR-152). */
    source: text("source", { enum: ["autobid", "quick", "custom_ui", "external"] }).notNull(),
    kind: text("kind", { enum: ["ai", "basic"] }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    periodDays: integer("period_days").notNull(),
    /** The exact proposal text sent. A snapshot: deleting a template never rewrites history. */
    description: text("description").notNull(),
    templateIds: bigint("template_ids", { mode: "number" }).array().notNull().default(sql`'{}'::bigint[]`),
    /** For AI bids: which AI template was used, which model wrote the text and what it cost in tokens (null for template bids). */
    aiTemplateId: bigint("ai_template_id", { mode: "number" }).references(() => aiTemplates.id, { onDelete: "set null" }),
    aiModel: text("ai_model"),
    aiInputTokens: integer("ai_input_tokens"),
    aiOutputTokens: integer("ai_output_tokens"),
    /**
     * pending: reserved, not yet sent. placed: Freelancer accepted it. simulated: recorded without sending (BIDS_LIVE is
     * off). failed: refused or not sent; a failed bid can be reserved again (a retry keeps the same row and its attempts).
     */
    status: text("status", { enum: ["pending", "placed", "simulated", "failed"] }).notNull(),
    freelancerBidId: bigint("freelancer_bid_id", { mode: "number" }),
    errorCode: text("error_code"),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    /**
     * Set when a bid BidPilot placed is no longer in the account's bid list on Freelancer, which happens when Freelancer deletes
     * the project (the bids on it go with it; seen live 2026-11-30). The row stays as history, marked, and is cleared if the bid
     * ever reappears. Null for every bid that still exists.
     */
    vanishedAt: timestamp("vanished_at", { withTimezone: true }),
    /**
     * Set when the bidder retracted a bid BidPilot placed: it is still on Freelancer, but no longer counts as a live offer. Found
     * by the bid import from the same list it already reads; cleared if the bid is listed as active again.
     */
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    /** Which step of the price order set the amount (see the pricing module), or `manual` when the person typed the price. Null for older and imported bids. */
    priceSource: text("price_source", { enum: ["skill_rule", "skill_set_rule", "category_rule", "currency_rule", "fixed_rule", "formula", "manual"] }),
    /** The skill the proposal was written around, by value like the profile. Null for older and imported bids, and for a text written by hand. */
    skillId: bigint("skill_id", { mode: "number" }),
    skillName: text("skill_name"),
    /** Why an AI proposal fell back to a template (the code), when AI was tried and did not produce the text. Null otherwise. */
    aiFallback: text("ai_fallback"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bids_account_project_uq").on(t.accountId, t.freelancerProjectId),
    index("bids_account_created_idx").on(t.accountId, t.createdAt.desc(), t.id.desc()),
    index("bids_pending_idx").on(t.createdAt).where(sql`${t.status} = 'pending'`),
    check("bids_status_chk", sql`${t.status} in ('pending', 'placed', 'simulated', 'failed')`),
    check("bids_source_chk", sql`${t.source} in ('autobid', 'quick', 'custom_ui', 'external')`),
    check("bids_kind_chk", sql`${t.kind} in ('ai', 'basic')`),
    check("bids_price_source_chk", sql`${t.priceSource} is null or ${t.priceSource} in ('skill_rule', 'skill_set_rule', 'category_rule', 'currency_rule', 'fixed_rule', 'formula', 'manual')`),
    check("bids_amount_chk", sql`${t.amount} > 0 and ${t.periodDays} between 1 and 365`),
  ],
);

/**
 * Settings that apply to every bid an account makes, by autobid or by hand. One row per account; no row means the defaults
 * (nothing sealed, template bids allowed). `aiOnly`: every bid the account makes by itself or with a quick bid must be an
 * AI proposal; when the AI cannot write one the bid is not made (no template stands in). `sealedBids`: when true, each bid is sealed
 * right after it is placed (a second call to Freelancer, free according to its fee list).
 */
export const bidSettings = pgTable("bid_settings", {
  accountId: bigint("account_id", { mode: "number" })
    .primaryKey()
    .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
  sealedBids: boolean("sealed_bids").notNull().default(false),
  aiOnly: boolean("ai_only").notNull().default(false),
  /** The details last used to sign an NDA for this account, so the form can be filled in. Null until one was signed. */
  ndaSigner: jsonb("nda_signer").$type<{ fullName: string; address: string; city: string; state: string; phone: string; country: string }>(),
  ...timestamps,
});

/** One row per try at sending a bid, for retries and diagnosis. */
export const bidAttempts = pgTable(
  "bid_attempts",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    bidId: bigint("bid_id", { mode: "number" })
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    attemptNo: integer("attempt_no").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    durationMs: integer("duration_ms").notNull().default(0),
    httpStatus: integer("http_status"),
    errorCode: text("error_code"),
    retryable: boolean("retryable").notNull().default(false),
    outcome: text("outcome", { enum: ["success", "simulated", "retry", "skip", "failed"] }).notNull(),
  },
  (t) => [uniqueIndex("bid_attempts_bid_attempt_uq").on(t.bidId, t.attemptNo), check("bid_attempts_outcome_chk", sql`${t.outcome} in ('success', 'simulated', 'retry', 'skip', 'failed')`)],
);
