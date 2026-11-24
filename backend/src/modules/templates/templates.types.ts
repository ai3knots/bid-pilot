import type { templateCategories } from "./templates.schema.js";

export type CategoryRecord = typeof templateCategories.$inferSelect;

export interface CategoryView {
  id: number;
  name: string;
  priority: number;
  includeInEveryBid: boolean;
}

export const toCategoryView = (c: CategoryRecord): CategoryView => ({
  id: c.id,
  name: c.name,
  priority: c.priority,
  includeInEveryBid: c.includeInEveryBid,
});

export interface TemplateView {
  id: number;
  categoryId: number;
  content: string;
  skillIds: number[];
  createdAt: string;
  updatedAt: string;
}

export type TemplateSort = "createdAt" | "category";

/** Suggested categories (PRD FR-031), in paragraph order. */
export const DEFAULT_CATEGORIES = ["Greeting", "Introduction", "Skill Showcase", "Portfolio", "Closing Line"] as const;
