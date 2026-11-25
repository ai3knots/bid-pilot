import type { accountSkills } from "./skills.schema.js";

export type SkillRecord = typeof accountSkills.$inferSelect;

export interface SkillView {
  skillId: number;
  name: string;
  state: "included" | "excluded";
  source: "profile" | "manual";
  enabled: boolean;
  priority: number | null;
}

export const toSkillView = (s: SkillRecord): SkillView => ({
  skillId: s.skillId,
  name: s.name,
  state: s.state,
  source: s.source,
  enabled: s.enabled,
  priority: s.priority,
});

/** A skill found in Freelancer's list, and whether the account already has it. */
export interface CatalogSkill {
  skillId: number;
  name: string;
  inAccount: "included" | "excluded" | null;
}

export interface SyncSummary {
  added: number;
  removed: number;
  unchanged: number;
  total: number;
}
