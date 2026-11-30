import type { SystemTokenStatus } from "./admin.types.js";

const DAY_MS = 86_400_000;
/** Warn this many days before the system token stops working (the same warning window as an account's token). */
export const SYSTEM_TOKEN_WARNING_DAYS = 5;

/**
 * When the poller's system token stops working. A personal token lasts a fixed number of days from the day it was generated
 * (30, per the Freelancer docs), and Freelancer does not tell us the date, so the operator states it (`INGEST_FLN_TOKEN_GENERATED_AT`).
 * Without it nothing is known and the fields are null. Pure: the date, the lifetime and the clock in, the status out.
 */
export function describeSystemToken(generatedAt: string | undefined, lifetimeDays: number, now: Date): SystemTokenStatus {
  const generated = generatedAt ? new Date(generatedAt) : null;
  if (!generated || Number.isNaN(generated.getTime())) return { generatedAt: null, expiresAt: null, daysLeft: null, expired: false, expiringSoon: false };
  const expires = new Date(generated.getTime() + lifetimeDays * DAY_MS);
  const msLeft = expires.getTime() - now.getTime();
  const daysLeft = Math.max(0, Math.ceil(msLeft / DAY_MS));
  return {
    generatedAt: generated.toISOString(),
    expiresAt: expires.toISOString(),
    daysLeft,
    expired: msLeft <= 0,
    expiringSoon: msLeft > 0 && daysLeft <= SYSTEM_TOKEN_WARNING_DAYS,
  };
}
