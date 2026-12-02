// Non-AI proposal assembly (PRD section 3.7, FR-013, FR-016 to FR-018, FR-030 to FR-041). Pure: randomness is injected.
import type { Rng } from "../../shared/domain/random.js";
import { resolveWildcards, type WildcardContext } from "./wildcards.js";

export interface AccountSkill {
  id: number;
  name: string;
  state: "included" | "excluded";
  enabled: boolean;
  /** Drag-and-drop order (1 is first); null means unprioritised. */
  priority: number | null;
}

export interface ProjectSkill {
  id: number;
  name: string;
}

export interface CategoryInput {
  id: number;
  name: string;
  /** Priority 1 is paragraph 1 (FR-033). */
  priority: number;
  includeInEveryBid: boolean;
}

export interface TemplateInput {
  id: number;
  categoryId: number;
  content: string;
  /** A template is used only for these skills. An empty list matches nothing. */
  skillIds: readonly number[];
}

export type SkillSelection =
  | { ok: true; skill: ProjectSkill; matching: ProjectSkill[] }
  | { ok: false; reason: "excluded_skill" | "no_matching_skill"; detail: string };

/**
 * Decides which project skill drives the bid.
 *  - A project with any excluded skill is never bid on (FR-013); an excluded skill wins over an included one.
 *  - Eligible skills are the project's skills that are included and enabled on the account (FR-018: one is enough).
 *  - The highest-priority eligible skill is used when any has a priority; otherwise one is picked at random (FR-016).
 *  - When the user clicks a specific skill (PRD section 3.14), that skill is used if it is one of the eligible ones.
 *  - `prefer` narrows the draw to those skills when any eligible skill is among them (the ones there is a template for); with
 *    none among them it changes nothing. `matching` always lists every eligible skill.
 */
export function selectSkill(projectSkills: readonly ProjectSkill[], accountSkills: readonly AccountSkill[], rng: Rng = Math.random, chosenSkillId?: number, prefer?: ReadonlySet<number>): SkillSelection {
  const excluded = new Set(accountSkills.filter((s) => s.state === "excluded").map((s) => s.id));
  const blocked = projectSkills.filter((s) => excluded.has(s.id));
  if (blocked.length) return { ok: false, reason: "excluded_skill", detail: blocked.map((s) => s.name).join(", ") };

  const usable = new Map(accountSkills.filter((s) => s.state === "included" && s.enabled).map((s) => [s.id, s]));
  const matching = projectSkills.filter((s) => usable.has(s.id));
  if (!matching.length) return { ok: false, reason: "no_matching_skill", detail: "no project skill is included and enabled" };

  if (chosenSkillId !== undefined) {
    const chosen = matching.find((s) => s.id === chosenSkillId);
    if (!chosen) return { ok: false, reason: "no_matching_skill", detail: "that skill is not one of the project's skills that the account has switched on" };
    return { ok: true, skill: chosen, matching };
  }

  const preferred = prefer ? matching.filter((s) => prefer.has(s.id)) : [];
  const drawFrom = preferred.length ? preferred : matching;
  const prioritised = drawFrom.filter((s) => usable.get(s.id)?.priority != null);
  let pool = drawFrom;
  if (prioritised.length) {
    const best = Math.min(...prioritised.map((s) => usable.get(s.id)?.priority ?? Infinity));
    pool = prioritised.filter((s) => usable.get(s.id)?.priority === best);
  }
  const skill = pool[Math.floor(rng() * pool.length)] ?? pool[0];
  if (!skill) return { ok: false, reason: "no_matching_skill", detail: "no project skill is included and enabled" };
  return { ok: true, skill, matching };
}

export interface AssembleInput {
  categories: readonly CategoryInput[];
  templates: readonly TemplateInput[];
  projectSkills: readonly ProjectSkill[];
  accountSkills: readonly AccountSkill[];
  context: Omit<WildcardContext, "jobSkills" | "matchingSkills">;
  rng?: Rng;
  /** Build the proposal around this project skill (a skill link, or per-skill generation in Customize). */
  skillId?: number;
  /** Chance that a category with "include in every bid" off is included in a given bid. The PRD says only "may be skipped". */
  optionalCategoryProbability?: number;
}

export type AssembleResult =
  | {
      ok: true;
      text: string;
      skill: ProjectSkill;
      paragraphs: { categoryId: number; templateId: number; text: string }[];
      /** Placeholders that could not be filled. The quality guard blocks sending when this is not empty. */
      unresolved: string[];
    }
  | { ok: false; reason: "excluded_skill" | "no_matching_skill" | "no_matching_template"; detail: string };

/**
 * Builds a proposal from templates: for each category in priority order, pick one random template that matches the
 * chosen skill, skip categories without a match silently, resolve wildcards, join the paragraphs.
 * If no paragraph results, nothing is sent and the caller shows a "no matching template" notice.
 */
export function assembleProposal(input: AssembleInput): AssembleResult {
  const rng = input.rng ?? Math.random;
  const selection = selectSkill(input.projectSkills, input.accountSkills, rng, input.skillId);
  if (!selection.ok) return selection;

  const ctx: WildcardContext = {
    ...input.context,
    jobSkills: input.projectSkills.map((s) => s.name),
    matchingSkills: selection.matching.map((s) => s.name),
  };
  const probability = input.optionalCategoryProbability ?? 0.5;

  const paragraphs: { categoryId: number; templateId: number; text: string }[] = [];
  const unresolved: string[] = [];
  for (const category of [...input.categories].sort((a, b) => a.priority - b.priority || a.id - b.id)) {
    const candidates = input.templates.filter((t) => t.categoryId === category.id && t.skillIds.includes(selection.skill.id));
    if (!candidates.length) continue;
    if (!category.includeInEveryBid && rng() >= probability) continue;
    const template = candidates[Math.floor(rng() * candidates.length)] ?? candidates[0];
    if (!template) continue;
    const resolved = resolveWildcards(template.content, ctx);
    unresolved.push(...resolved.unresolved);
    paragraphs.push({ categoryId: category.id, templateId: template.id, text: resolved.text.trim() });
  }

  if (!paragraphs.length) return { ok: false, reason: "no_matching_template", detail: `no template matches skill "${selection.skill.name}"` };
  return { ok: true, text: paragraphs.map((p) => p.text).join("\n\n"), skill: selection.skill, paragraphs, unresolved };
}
