import { z } from "zod";

const accountId = z.coerce.number().int().positive();

/** Omit `accountId` to act on the global switch. */
export const activateBody = z.object({
  accountId: accountId.optional(),
  reason: z.string().trim().min(3).max(200),
});

export const clearQuery = z.object({ accountId: accountId.optional() });
