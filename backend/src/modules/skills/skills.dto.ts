import { z } from "zod";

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

export const priorityBody = z.object({
  skillIds: z.array(z.number().int().positive()).min(1).max(500),
});
