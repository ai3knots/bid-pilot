import { z } from "zod";
import { pageQuery } from "../../shared/http/pagination.js";

export const skillSetBody = z.object({
  name: z.string().trim().min(1).max(80),
  skillIds: z
    .array(z.number().int().positive())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, "must not contain duplicates"),
});

export const skillSetListQuery = pageQuery.extend({ sort: z.enum(["name", "createdAt"]).default("createdAt") });
