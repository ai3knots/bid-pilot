import { z } from "zod";
import { isRealMonth, isValidTimeZone } from "../../shared/domain/timezone.js";

export const activityQuery = z.object({
  /** YYYY-MM. Defaults to the current month in `tz`. */
  month: z.string().refine(isRealMonth, "must be a month written YYYY-MM").optional(),
  tz: z.string().max(64).refine(isValidTimeZone, "must be an IANA time zone, for example Asia/Karachi").default("UTC"),
  importance: z.enum(["important", "other"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(200).optional(),
});
