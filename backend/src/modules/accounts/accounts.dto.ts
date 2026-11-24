import { z } from "zod";

const token = z.string().trim().min(8).max(512);

export const connectBody = z.object({
  token,
  label: z.string().trim().min(1).max(80).optional(),
});

export const replaceTokenBody = z.object({ token });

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
