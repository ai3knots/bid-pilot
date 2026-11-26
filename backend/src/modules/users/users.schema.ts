import { sql } from "drizzle-orm";
import { bigint, boolean, check, pgTable, text, timestamp, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";

export const users = pgTable(
  "users",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    /** Stored lower-cased by the service; the unique index below also enforces case-insensitivity. */
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role", { enum: ["admin", "operator"] }).notNull().default("operator"),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    /**
     * The authenticator-app secret, encrypted (a sealed JSON string, bound to this user). While `totpEnabledAt` is null it is a
     * pending setup that signing in does not yet ask for.
     */
    totpSecret: text("totp_secret"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** The last time step a code was accepted for, so a code cannot be used twice. */
    totpLastStep: bigint("totp_last_step", { mode: "number" }),
    /** Hashes of the recovery codes not used yet. A code is removed when it is used. */
    recoveryCodesHash: text("recovery_codes_hash").array().notNull().default(sql`'{}'::text[]`),
    /** Set when an administrator chose the password: the person must replace it before doing anything else. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** The administrator who created this user (null for the first admin, made from the command line). */
    createdBy: bigint("created_by", { mode: "number" }).references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`),
    check("users_role_chk", sql`${t.role} in ('admin', 'operator')`),
  ],
);
