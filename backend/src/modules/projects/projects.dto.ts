import { z } from "zod";

export const feedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(200).optional(),
  decision: z.enum(["pending", "would_bid", "skip"]).optional(),
});

export const projectIdParam = z.object({ projectId: z.coerce.number().int().positive() });
