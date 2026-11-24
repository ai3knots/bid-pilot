import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { freelancerAccounts } from "./accounts.schema.js";

/**
 * A Freelancer access token, encrypted with AES-256-GCM (see infra/crypto/tokenVault.ts). Only one token per
 * account is active at a time; replacing a token revokes the old row, which is kept for the audit trail.
 * Nothing here is ever returned by the API or written to a log.
 */
export const accountTokens = pgTable(
  "account_tokens",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    keyId: text("key_id").notNull(),
    kind: text("kind", { enum: ["personal", "oauth"] }).notNull().default("personal"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
    /** 30 days after entry for a personal token, per the API documentation (not yet observed). */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("account_tokens_one_active_uq").on(t.accountId).where(sql`${t.revokedAt} is null`),
    index("account_tokens_expiry_idx").on(t.expiresAt).where(sql`${t.revokedAt} is null`),
    check("account_tokens_kind_chk", sql`${t.kind} in ('personal', 'oauth')`),
  ],
);
