import { z } from "zod";
import { LISTING_TYPES } from "./projects.types.js";

/** `listing=featured,urgent` or `listing=featured&listing=urgent`: both arrive here as a string or an array. */
const listing = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v),
  z.array(z.enum(LISTING_TYPES as [string, ...string[]])).max(LISTING_TYPES.length),
);

export const feedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(200).optional(),
  decision: z.enum(["pending", "would_bid", "skip"]).optional(),
  projectType: z.enum(["fixed", "hourly"]).optional(),
  /** Show only projects that carry at least one of these listing types. */
  listing: listing.optional(),
  /** Case-insensitive match against title or description (Search Projects box). */
  q: z.string().trim().min(1).max(120).optional(),
  /** Show only projects the account's AI filters would not give an AI bid (applies to the loaded page). */
  aiMismatch: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

/** A freelancer.com project address pasted by a person. */
export const lookupQuery = z.object({ link: z.string().trim().min(10).max(500) });

export const projectIdParam = z.object({ projectId: z.coerce.number().int().positive() });
