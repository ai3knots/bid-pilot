export interface AiTemplateView {
  id: number;
  wordCount: number;
  content: string;
  portfolioLinks: string[];
  skillIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface AiTemplateInput {
  wordCount: number;
  content: string;
  portfolioLinks: string[];
  skillIds: number[];
}

export type AiTemplateSort = "createdAt" | "wordCount";
