import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/**
 * The profiles synced from an account's Freelancer page: the general profile and the sub-profiles. `description` is what
 * Freelancer says; `customDescription` is what the person wrote in BidPilot to override it for AI matching. A sync never
 * touches the custom text.
 */
export const freelancerProfiles = pgTable(
  "freelancer_profiles",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["general", "sub"] }).notNull(),
    /** Freelancer's id for a sub-profile; for the general profile, the Freelancer user id. */
    freelancerProfileId: bigint("freelancer_profile_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Null means "use the Freelancer description". */
    customDescription: text("custom_description"),
    /** The skills selected on the profile, for display and as an array so a project's skills can be matched against it. */
    skills: jsonb("skills").$type<{ id: number; name: string }[]>().notNull().default([]),
    skillIds: bigint("skill_ids", { mode: "number" }).array().notNull().default(sql`'{}'::bigint[]`),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("freelancer_profiles_account_profile_uq").on(t.accountId, t.kind, t.freelancerProfileId),
    index("freelancer_profiles_account_idx").on(t.accountId),
    check("freelancer_profiles_kind_chk", sql`${t.kind} in ('general', 'sub')`),
  ],
);

/** Per-account switches for the profile features. One row per account, created on first change. */
export const profileSettings = pgTable("profile_settings", {
  accountId: bigint("account_id", { mode: "number" })
    .primaryKey()
    .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
  /** Whether autobid asks the AI if a project matches one of the profiles before it bids. */
  aiMatchEnabled: boolean("ai_match_enabled").notNull().default(false),
  ...timestamps,
});
