// Which AI template writes a proposal, and which of the project's skills it is written around. Pure: randomness is injected.
import type { Rng } from "../../shared/domain/random.js";
import type { AccountSkill, ProjectSkill } from "./assemble.js";

export interface CoveringTemplate {
  id: number;
  skillIds: readonly number[];
}

export interface AiPick<T> {
  template: T;
  /** The skill the proposal is written around: one of the project's skills that `template` covers. */
  skill: ProjectSkill;
}

const any = <T>(list: readonly T[], rng: Rng): T | undefined => list[Math.floor(rng() * list.length)] ?? list[0];

/**
 * The template that fits a project best, so a bid is not lost, or given the wrong portfolio, because of which skill happened to be
 * drawn:
 *  1. Only skills an AI template covers are in the running (`matching` is the project's skills the account has on).
 *  2. A skill priority still rules (FR-016): among the covered skills, the highest-priority one must be in the template.
 *  3. Of the templates left, those covering the most of the project's skills win; an exact tie is drawn at random.
 *  4. The proposal is written around the priority skill, else one drawn from the skills the winning template covers.
 * With `chosenSkillId` (a skill link, or Customize) that skill is the focus and only templates written for it are considered.
 * Null when no template covers any of the skills: the caller then has no AI proposal for this project.
 */
export function pickAiTemplate<T extends CoveringTemplate>(templates: readonly T[], matching: readonly ProjectSkill[], accountSkills: readonly AccountSkill[], rng: Rng = Math.random, chosenSkillId?: number): AiPick<T> | null {
  const covered = (t: T): ProjectSkill[] => matching.filter((s) => t.skillIds.includes(s.id));
  let pool = templates.filter((t) => (chosenSkillId === undefined ? covered(t).length > 0 : t.skillIds.includes(chosenSkillId)));
  if (!pool.length) return null;

  let focus = chosenSkillId === undefined ? undefined : matching.find((s) => s.id === chosenSkillId);
  if (chosenSkillId === undefined) {
    const priorityOf = new Map(accountSkills.flatMap((s) => (s.priority === null ? [] : [[s.id, s.priority] as const])));
    const ranked = matching.filter((s) => priorityOf.has(s.id) && pool.some((t) => t.skillIds.includes(s.id)));
    if (ranked.length) {
      const best = Math.min(...ranked.map((s) => priorityOf.get(s.id) ?? Number.POSITIVE_INFINITY));
      focus = any(ranked.filter((s) => priorityOf.get(s.id) === best), rng);
      const id = focus?.id;
      pool = pool.filter((t) => id !== undefined && t.skillIds.includes(id));
    }
  }

  const most = Math.max(...pool.map((t) => covered(t).length));
  const template = any(pool.filter((t) => covered(t).length === most), rng);
  if (!template) return null;
  const skill = focus ?? any(covered(template), rng);
  return skill ? { template, skill } : null;
}
