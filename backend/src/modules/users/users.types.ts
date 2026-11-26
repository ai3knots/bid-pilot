import type { users } from "./users.schema.js";

/** A full user row, including the password hash. Never send this to a client; use PublicUser. */
export type UserRecord = typeof users.$inferSelect;

export interface PublicUser {
  id: number;
  email: string;
  role: "admin" | "operator";
  /** Whether signing in asks for a code from an authenticator app. */
  twoFactorEnabled: boolean;
  /** An administrator chose this person's password, so they must set their own before anything else. */
  mustChangePassword: boolean;
}

export const toPublicUser = (u: UserRecord): PublicUser => ({
  id: u.id,
  email: u.email,
  role: u.role,
  twoFactorEnabled: u.totpEnabledAt !== null,
  mustChangePassword: u.mustChangePassword,
});

/** What an administrator sees of a user. No hash, no secret, no recovery codes. */
export interface AdminUser {
  id: number;
  email: string;
  role: "admin" | "operator";
  disabled: boolean;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

export const toAdminUser = (u: UserRecord): AdminUser => ({
  id: u.id,
  email: u.email,
  role: u.role,
  disabled: u.disabledAt !== null,
  twoFactorEnabled: u.totpEnabledAt !== null,
  mustChangePassword: u.mustChangePassword,
  createdAt: u.createdAt.toISOString(),
});
