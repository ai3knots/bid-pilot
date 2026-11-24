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
