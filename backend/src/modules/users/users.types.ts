import type { users } from "./users.schema.js";

/** A full user row, including the password hash. Never send this to a client; use PublicUser. */
export type UserRecord = typeof users.$inferSelect;

export interface PublicUser {
  id: number;
  email: string;
  role: "admin" | "operator";
  /** Whether signing in asks for a code from an authenticator app. */
  twoFactorEnabled: boolean;
}

export const toPublicUser = (u: UserRecord): PublicUser => ({ id: u.id, email: u.email, role: u.role, twoFactorEnabled: u.totpEnabledAt !== null });
