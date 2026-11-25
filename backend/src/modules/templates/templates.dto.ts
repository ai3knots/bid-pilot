import { z } from "zod";
import { pageQuery } from "../../shared/http/pagination.js";

export const categoryBody = z.object({
  name: z.string().trim().min(1).max(60),
  includeInEveryBid: z.boolean().default(true),
});
export const categoryPatch = z
  .object({ name: z.string().trim().min(1).max(60), includeInEveryBid: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "at least one field is required");
export const moveBody = z.object({ direction: z.enum(["up", "down"]) });

export const templateBody = z.object({
  categoryId: z.number().int().positive(),
  content: z.string().trim().min(1).max(3000),
  skillIds: z
    .array(z.number().int().positive())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, "must not contain duplicates"),
});

export const templatePreviewBody = z.object({ skillId: z.number().int().positive() });

export const templateListQuery = pageQuery.extend({
  sort: z.enum(["createdAt", "category"]).default("createdAt"),
  categoryId: z.coerce.number().int().positive().optional(),
  skillId: z.coerce.number().int().positive().optional(),
});
