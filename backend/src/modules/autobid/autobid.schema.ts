import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, pgTable, smallint, text, time, timestamp } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/**
 * Autobidding settings, one row per account (PRD FR-070 to FR-079). Nothing consumes these until the bid
 * orchestrator exists (Phase 3), and real bids stay impossible while BIDS_LIVE is false.
 */
export const autobidSettings = pgTable(
  "autobid_settings",
  {
    accountId: bigint("account_id", { mode: "number" })
      .primaryKey()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /**
     * When autobidding was last turned on (by a person or a schedule). Only projects that first reached BidPilot after this
     * moment are bid on, so switching it on never works through a backlog of older matches. Null for settings that predate it.
     */
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    /** Seconds between a project's posting and the first bid attempt (FR-071; 60 recommended). */
    delaySeconds: integer("delay_seconds").notNull().default(60),
    /** Seconds between consecutive automatic bids (FR-073). */
    intervalSeconds: integer("interval_seconds").notNull().default(60),
    /** The duration the user chose, kept for the summary message; null means no time limit (FR-074). */
    timeLimitMinutes: integer("time_limit_minutes"),
    /** When the time limit runs out; null means no time limit. */
    timeLimitUntil: timestamp("time_limit_until", { withTimezone: true }),
    /** Stop after this many autobid-placed bids; null means no limit (FR-075). Manual bids never count (FR-078). */
    bidsLimit: integer("bids_limit"),
    bidsPlaced: integer("bids_placed").notNull().default(0),
    stoppedReason: text("stopped_reason"),
    ...timestamps,
  },
  (t) => [
    check("autobid_delay_chk", sql`${t.delaySeconds} between 0 and 3600`),
    check("autobid_interval_chk", sql`${t.intervalSeconds} between 0 and 86400`),
    check("autobid_time_limit_chk", sql`${t.timeLimitMinutes} is null or ${t.timeLimitMinutes} >= 1`),
    check("autobid_bids_limit_chk", sql`${t.bidsLimit} is null or ${t.bidsLimit} >= 1`),
    check("autobid_bids_placed_chk", sql`${t.bidsPlaced} >= 0`),
  ],
);

/**
 * A weekly time to start autobidding by itself ("every Friday at 07:00 in New York, stop after 9 hours or 50 bids").
 * The start time is wall-clock time in `timezone`, so it follows daylight saving. `lastFiredOn` is the local date it
 * last started, which is what makes it start once a day however many workers or ticks notice it.
 */
export const autobidSchedules = pgTable(
  "autobid_schedules",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    /** 0 is Sunday, 6 is Saturday. At least one. */
    days: smallint("days").array().notNull(),
    startTime: time("start_time").notNull(),
    timezone: text("timezone").notNull(),
    /** Stop this long after it starts; null means no time limit. */
    stopAfterHours: integer("stop_after_hours"),
    /** Stop after this many autobid bids; null means no bids limit. */
    stopAfterBids: integer("stop_after_bids"),
    enabled: boolean("enabled").notNull().default(true),
    lastFiredOn: date("last_fired_on", { mode: "string" }),
    ...timestamps,
  },
  (t) => [
    index("autobid_schedules_account_idx").on(t.accountId),
    check("autobid_schedules_days_chk", sql`cardinality(${t.days}) between 1 and 7 and ${t.days} <@ array[0,1,2,3,4,5,6]::smallint[]`),
    check("autobid_schedules_hours_chk", sql`${t.stopAfterHours} is null or ${t.stopAfterHours} between 1 and 168`),
    check("autobid_schedules_bids_chk", sql`${t.stopAfterBids} is null or ${t.stopAfterBids} >= 1`),
  ],
);
