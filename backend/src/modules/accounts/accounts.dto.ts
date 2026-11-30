import { z } from "zod";

const token = z.string().trim().min(8).max(512);

/**
 * When the token was generated on Freelancer (a date, or a date and time). A personal token lasts 30 days from then, so with
 * it BidPilot knows the exact day the token stops working; without it, the token is assumed to be new.
 */
export const tokenGeneratedAt = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional();

export const connectBody = z.object({
  token,
  label: z.string().trim().min(1).max(80).optional(),
  tokenGeneratedAt,
});

export const replaceTokenBody = z.object({ token, tokenGeneratedAt });

export const updateAccountBody = z
  .object({
    label: z.string().trim().min(1).max(80),
    // Only these two are settable by the user. `token_expired` and `restricted` are set by the system.
    status: z.enum(["active", "paused"]),
    executionMode: z.enum(["assisted", "auto"]),
    bidAllowancePerMonth: z.number().int().min(0).max(100_000).nullable(),
    allowanceResetDay: z.number().int().min(1).max(28),
    showExcludedSkillsInSearch: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "at least one field is required");

export const accountIdParam = z.object({ accountId: z.coerce.number().int().positive() });
