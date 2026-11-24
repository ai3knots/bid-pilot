import { z } from "zod";

export const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(200).optional(),
});

export const previewParams = z.object({ projectId: z.coerce.number().int().positive() });
