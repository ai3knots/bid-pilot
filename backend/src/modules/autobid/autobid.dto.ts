import { z } from "zod";
import { isValidTimeZone } from "../../shared/domain/timezone.js";

/** A weekly start. Days are 0 (Sunday) to 6 (Saturday); the time is 24-hour wall-clock time in the zone. */
export const scheduleBody = z.object({
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .transform((list) => [...new Set(list)].sort((a, b) => a - b)),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be a 24-hour time written HH:MM"),
  timezone: z.string().max(64).refine(isValidTimeZone, "must be an IANA time zone, for example Asia/Karachi"),
  stopAfterHours: z.number().int().min(1).max(168).nullable().default(null),
  stopAfterBids: z.number().int().min(1).max(100_000).nullable().default(null),
  enabled: z.boolean().default(true),
});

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
