import { z } from "zod";

export const catalogQuery = z.object({ q: z.string().trim().min(2).max(60) });

export const skillIdParam = z.object({ skillId: z.coerce.number().int().positive() });

export const addSkillBody = z.object({
  skillId: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  state: z.enum(["included", "excluded"]).default("excluded"),
});

export const updateSkillBody = z
  .object({ enabled: z.boolean(), state: z.enum(["included", "excluded"]) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "at least one field is required");

/** Several skills at once: a list of ids, or "all" for every skill of the account. */
export const bulkSkillsBody = z
  .object({
    skillIds: z.union([z.literal("all"), z.array(z.number().int().positive()).min(1).max(500)]),
    enabled: z.boolean().optional(),
    state: z.enum(["included", "excluded"]).optional(),
  })
  .refine((v) => v.enabled !== undefined || v.state !== undefined, "send enabled, state or both");

export const priorityBody = z.object({
  skillIds: z.array(z.number().int().positive()).min(1).max(500),
});
