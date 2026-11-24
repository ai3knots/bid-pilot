import { z } from "zod";
import { pageQuery } from "../../shared/http/pagination.js";

const link = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), "must be an http(s) link");

export const aiTemplateBody = z.object({
  wordCount: z.number().int().min(20).max(1000),
  content: z.string().trim().min(1).max(5000),
  portfolioLinks: z.array(link).max(10).default([]),
  skillIds: z
    .array(z.number().int().positive())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, "must not contain duplicates"),
});

export const aiTemplateListQuery = pageQuery.extend({
  sort: z.enum(["createdAt", "wordCount"]).default("createdAt"),
  skillId: z.coerce.number().int().positive().optional(),
});

/** The "Help me set up templates" questions (PRD FR-051). There is no "address the client by name" question: the API has no name. */
export const wizardBody = z.object({
  kind: z.enum(["individual", "company"]),
  yearsOfExperience: z.number().int().min(0).max(60),
  experience: z.string().trim().min(1).max(1500),
  closingName: z.string().trim().min(1).max(80).optional(),
  wordCount: z.number().int().min(20).max(1000),
  portfolioLinks: z.array(link).max(10).default([]),
});
