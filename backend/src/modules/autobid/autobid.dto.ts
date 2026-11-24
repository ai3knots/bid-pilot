import { z } from "zod";

export const autobidBody = z
  .object({
    enabled: z.boolean(),
    delaySeconds: z.number().int().min(0).max(3600),
    intervalSeconds: z.number().int().min(0).max(86_400),
    timeLimitMinutes: z.number().int().min(1).max(60 * 24 * 30).nullable(),
    bidsLimit: z.number().int().min(1).max(100_000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "at least one field is required");
