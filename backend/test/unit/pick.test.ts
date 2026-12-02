import { describe, expect, it } from "vitest";
import { pickAiTemplate, selectSkill, type AccountSkill, type ProjectSkill } from "../../src/modules/proposals/index.js";
import { seededRng } from "../../src/shared/domain/random.js";

const skill = (id: number, name: string, priority: number | null = null): AccountSkill => ({ id, name, state: "included", enabled: true, priority });
const PHOTOSHOP = { id: 1, name: "Photoshop" };
const RENDERING = { id: 2, name: "3D Rendering" };
const INTERIOR = { id: 3, name: "Interior Design" };
const ARCHITECTURE = { id: 4, name: "Architecture" };
const COPYWRITING = { id: 5, name: "Copywriting" };
const account = [skill(1, "Photoshop"), skill(2, "3D Rendering"), skill(3, "Interior Design"), skill(4, "Architecture"), skill(5, "Copywriting")];

const graphic = { id: 29, skillIds: [1] };
const interiors = { id: 30, skillIds: [2, 3, 4] };
const product = { id: 31, skillIds: [2, 3] };
const templates = [graphic, interiors, product];

/** Many draws, so a random choice that could go wrong would show. */
const draws = (project: ProjectSkill[], list = templates, acc = account, chosen?: number) => Array.from({ length: 200 }, (_, i) => pickAiTemplate(list, project, acc, seededRng(i + 1), chosen));
const templatesOf = (d: ReturnType<typeof draws>) => [...new Set(d.map((p) => p?.template.id ?? null))].sort();
const skillsOf = (d: ReturnType<typeof draws>) => [...new Set(d.map((p) => p?.skill.id ?? null))].sort();

describe("pickAiTemplate", () => {
  it("uses the template that covers the most of the project's skills, however the draw would have gone", () => {
    const d = draws([PHOTOSHOP, RENDERING, INTERIOR, ARCHITECTURE]);
    expect(templatesOf(d)).toEqual([30]); // 3 of the 4, against 2 and 1
    expect(skillsOf(d)).toEqual([2, 3, 4]); // the focus skill is always one that template covers, never Photoshop
  });

  it("only draws skills a template covers: an uncovered skill in the project never loses the bid", () => {
    const d = draws([COPYWRITING, PHOTOSHOP]);
    expect(templatesOf(d)).toEqual([29]);
    expect(skillsOf(d)).toEqual([1]);
  });

  it("draws between templates only when they cover equally many of the project's skills", () => {
    expect(templatesOf(draws([RENDERING, INTERIOR]))).toEqual([30, 31]);
    expect(templatesOf(draws([PHOTOSHOP, RENDERING]))).toEqual([29, 30, 31]);
  });

  it("keeps a skill priority in charge: the highest-priority covered skill is the focus, and the template must have it", () => {
    const ranked = [skill(1, "Photoshop", 1), ...account.slice(1)];
    const d = draws([PHOTOSHOP, RENDERING, INTERIOR, ARCHITECTURE], templates, ranked);
    expect(templatesOf(d)).toEqual([29]);
    expect(skillsOf(d)).toEqual([1]);
    // among the templates with the priority skill, coverage still decides
    const rendering = [account[0]!, skill(2, "3D Rendering", 1), ...account.slice(2)];
    const e = draws([PHOTOSHOP, RENDERING, INTERIOR, ARCHITECTURE], templates, rendering);
    expect(templatesOf(e)).toEqual([30]);
    expect(skillsOf(e)).toEqual([2]);
  });

  it("ignores a priority on a skill no template covers", () => {
    const ranked = [...account.slice(0, 4), skill(5, "Copywriting", 1)];
    const d = draws([COPYWRITING, PHOTOSHOP], templates, ranked);
    expect(skillsOf(d)).toEqual([1]);
  });

  it("with a chosen skill (a skill link) keeps that focus and picks among the templates written for it, by coverage", () => {
    const d = draws([PHOTOSHOP, RENDERING, INTERIOR, ARCHITECTURE], templates, account, 2);
    expect(templatesOf(d)).toEqual([30]);
    expect(skillsOf(d)).toEqual([2]);
    expect(templatesOf(draws([PHOTOSHOP, RENDERING], templates, account, 1))).toEqual([29]);
  });

  it("returns nothing when no template covers any of the skills, or none covers the chosen one", () => {
    expect(pickAiTemplate(templates, [COPYWRITING], account, seededRng(1))).toBeNull();
    expect(pickAiTemplate(templates, [COPYWRITING, PHOTOSHOP], account, seededRng(1), 5)).toBeNull();
    expect(pickAiTemplate([], [PHOTOSHOP], account, seededRng(1))).toBeNull();
  });
});

describe("selectSkill with a preference (used to find a skill that has a basic template)", () => {
  const project = [COPYWRITING, PHOTOSHOP, RENDERING];
  const picks = (prefer?: Set<number>) => [...new Set(Array.from({ length: 100 }, (_, i) => {
    const s = selectSkill(project, account, seededRng(i + 1), undefined, prefer);
    return s.ok ? s.skill.id : null;
  }))].sort();

  it("draws among the preferred skills, and as before when none of them is in the project", () => {
    expect(picks(new Set([1]))).toEqual([1]);
    expect(picks(new Set([1, 2]))).toEqual([1, 2]);
    expect(picks(new Set([99]))).toEqual([1, 2, 5]);
    expect(picks()).toEqual([1, 2, 5]);
  });

  it("still reports every eligible skill as matching", () => {
    const s = selectSkill(project, account, seededRng(1), undefined, new Set([1]));
    expect(s.ok && s.matching.map((m) => m.id)).toEqual([5, 1, 2]);
  });
});
