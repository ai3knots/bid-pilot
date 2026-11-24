export interface SkillSetView {
  id: number;
  name: string;
  skills: { skillId: number; name: string }[];
  createdAt: string;
  updatedAt: string;
}

export type SkillSetSort = "name" | "createdAt";
