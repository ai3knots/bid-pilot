import { z } from "zod";

/**
 * Offset pagination for small admin tables (templates, skill sets), where the PRD asks for search, sort and numbered
 * pages (FR-022, FR-045). Page size is capped. Large append-only feeds (projects, bids) use cursors instead.
 */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
});
export type PageQuery = z.infer<typeof pageQuery>;

export function pageMeta(total: number, page: number, pageSize: number): { page: number; pageSize: number; total: number; totalPages: number } {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export type IdParam = z.infer<typeof idParam>;

/** Escapes LIKE wildcards so a search for "100%" matches the text, not everything. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
