import { z } from "zod";

export const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(200).optional(),
});

export const projectParams = z.object({ projectId: z.coerce.number().int().positive() });

/** Generate Random Bid (no body), or generate for one skill (a skill link, or per-skill generation in Customize). */
/** `mode`: "auto" (the account's rules decide between AI and templates, the default), "ai" or "basic". */
const mode = z.enum(["auto", "ai", "basic"]);
export const previewBody = z.object({ skillId: z.number().int().positive().optional(), mode: mode.optional() }).optional().default({});

/**
 * Place Bid sends `{}`; a skill link sends `skillId`; Customize sends the text and/or price it edited. Anything left out
 * is generated from the account's templates and pricing rules. Prices are in the project's own currency.
 */
export const placeBidBody = z
  .object({
    skillId: z.number().int().positive().optional(),
    amount: z.number().positive().max(10_000_000).optional(),
    periodDays: z.number().int().min(1).max(365).optional(),
    text: z.string().trim().min(1).max(5000).optional(),
    mode: mode.optional(),
  })
  .optional()
  .default({});

/** Lets a repeated request (a double click, a retry after a timeout) return the first result instead of bidding twice. */
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/, "must be 8 to 128 characters: letters, digits, _ . : -");
