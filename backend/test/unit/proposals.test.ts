import { describe, expect, it } from "vitest";
import {
  assembleProposal,
  findWildcards,
  resolveWildcards,
  selectSkill,
  type AccountSkill,
  type CategoryInput,
  type TemplateInput,
} from "../../src/modules/proposals/index.js";
import { seededRng } from "../../src/shared/domain/random.js";

const skill = (id: number, name: string, extra: Partial<AccountSkill> = {}): AccountSkill => ({ id, name, state: "included", enabled: true, priority: null, ...extra });
const ctx = { projectTitle: "Build a store", jobSkills: ["PHP", "MySQL", "Python"], matchingSkills: ["PHP", "MySQL"], country: "Canada" };

describe("resolveWildcards", () => {
  it("replaces every supported wildcard, tolerating spaces and case", () => {
    const r = resolveWildcards("{{project_title}} | {{ Job_Skills }} | {{matching_job_skills}} | {{country}}", ctx);
    expect(r).toEqual({ text: "Build a store | PHP, MySQL, Python | PHP, MySQL | Canada", unresolved: [] });
  });

  it("owner wildcards use the fallback because the API has no client name (FR-042a)", () => {
    expect(resolveWildcards("Hi {{owner_first_name}}, {{owner_full_name}}", ctx).text).toBe("Hi there, there");
    expect(resolveWildcards("Hi {{owner_first_name}}", { ...ctx, ownerNameFallback: "Hello" }).text).toBe("Hi Hello");
  });

  it("leaves unknown placeholders in place and reports them", () => {
    const r = resolveWildcards("Hello {{client_nickname}}", ctx);
    expect(r.text).toBe("Hello {{client_nickname}}");
    expect(r.unresolved).toEqual(["{{client_nickname}}"]);
  });

  it("does not allow portfolio links in a basic template, but does in an AI template", () => {
    const withLinks = { ...ctx, portfolioLinks: ["https://me.example"] };
    expect(resolveWildcards("See {{portfolio_links}}", withLinks).unresolved).toEqual(["{{portfolio_links}}"]);
    expect(resolveWildcards("See {{portfolio_links}}", withLinks, { allowed: ["portfolio_links"] })).toEqual({ text: "See https://me.example", unresolved: [] });
  });

  it("reports a wildcard that has no value rather than printing nothing", () => {
    expect(resolveWildcards("From {{country}}", { ...ctx, country: undefined }).unresolved).toEqual(["{{country}}"]);
  });

  it("substitutes in one pass: a hostile title cannot trigger another substitution", () => {
    const r = resolveWildcards("Re: {{project_title}}", { ...ctx, projectTitle: "{{country}} {{owner_full_name}}" });
    expect(r.text).toBe("Re: {{country}} {{owner_full_name}}");
  });

  it("strips control characters from stranger-supplied values", () => {
    expect(resolveWildcards("{{project_title}}", { ...ctx, projectTitle: "A\u001b[31m\nB" }).text).toBe("A [31m B");
  });

  it("findWildcards lists the keys a template uses", () => {
    expect(findWildcards("{{Country}} and {{ nope }}")).toEqual(["country", "nope"]);
  });
});

describe("selectSkill", () => {
  const project = [
    { id: 1, name: "PHP" },
    { id: 2, name: "MySQL" },
    { id: 3, name: "Python" },
  ];

  it("never selects a project that has an excluded skill (FR-013), even if others match", () => {
    const account = [skill(1, "PHP"), skill(3, "Python", { state: "excluded" })];
    for (let seed = 1; seed <= 200; seed++) {
      const r = selectSkill(project, account, seededRng(seed));
      expect(r).toMatchObject({ ok: false, reason: "excluded_skill" });
    }
  });

  it("one matching skill is enough (FR-018)", () => {
    const r = selectSkill(project, [skill(2, "MySQL")]);
    expect(r).toMatchObject({ ok: true, skill: { id: 2 } });
  });

  it("ignores disabled skills and reports no match", () => {
    expect(selectSkill(project, [skill(1, "PHP", { enabled: false })])).toMatchObject({ ok: false, reason: "no_matching_skill" });
    expect(selectSkill(project, [skill(9, "Other")])).toMatchObject({ ok: false, reason: "no_matching_skill" });
  });

  it("picks the highest priority among matching skills", () => {
    const account = [skill(1, "PHP", { priority: 3 }), skill(2, "MySQL", { priority: 1 }), skill(3, "Python")];
    for (let seed = 1; seed <= 100; seed++) expect(selectSkill(project, account, seededRng(seed))).toMatchObject({ ok: true, skill: { id: 2 } });
  });

  it("uses the skill the user clicked, even over a higher-priority one, but only if it is usable", () => {
    const account = [skill(1, "PHP", { priority: 1 }), skill(2, "MySQL"), skill(3, "Python", { enabled: false })];
    for (let seed = 1; seed <= 50; seed++) expect(selectSkill(project, account, seededRng(seed), 2)).toMatchObject({ ok: true, skill: { id: 2 } });
    expect(selectSkill(project, account, seededRng(1), 3)).toMatchObject({ ok: false, reason: "no_matching_skill" }); // switched off
    expect(selectSkill(project, account, seededRng(1), 99)).toMatchObject({ ok: false, reason: "no_matching_skill" }); // not a project skill
  });

  it("an excluded skill still blocks the project, whichever skill was clicked", () => {
    const account = [skill(1, "PHP"), skill(3, "Python", { state: "excluded" })];
    expect(selectSkill(project, account, seededRng(1), 1)).toMatchObject({ ok: false, reason: "excluded_skill" });
  });

  it("is random across matching skills when none has a priority (FR-016)", () => {
    const account = [skill(1, "PHP"), skill(2, "MySQL"), skill(3, "Python")];
    const seen = new Set<number>();
    for (let seed = 1; seed <= 200; seed++) {
      const r = selectSkill(project, account, seededRng(seed));
      if (r.ok) seen.add(r.skill.id);
    }
    expect(seen).toEqual(new Set([1, 2, 3]));
  });
});

describe("assembleProposal", () => {
  const categories: CategoryInput[] = [
    { id: 10, name: "Closing", priority: 3, includeInEveryBid: true },
    { id: 11, name: "Greeting", priority: 1, includeInEveryBid: true },
    { id: 12, name: "Intro", priority: 2, includeInEveryBid: true },
    { id: 13, name: "Portfolio", priority: 4, includeInEveryBid: true },
  ];
  const templates: TemplateInput[] = [
    { id: 1, categoryId: 11, content: "Hello {{owner_first_name}},", skillIds: [1] },
    { id: 2, categoryId: 12, content: "I saw \"{{project_title}}\" and work with {{matching_job_skills}}.", skillIds: [1, 2] },
    { id: 3, categoryId: 10, content: "Best regards", skillIds: [1, 2, 3] },
    { id: 4, categoryId: 13, content: "Only for Python work", skillIds: [3] },
  ];
  const base = {
    categories,
    templates,
    projectSkills: [
      { id: 1, name: "PHP" },
      { id: 2, name: "MySQL" },
    ],
    accountSkills: [skill(1, "PHP", { priority: 1 }), skill(2, "MySQL")],
    context: { projectTitle: "Build a store", country: "Canada" },
  };

  it("joins paragraphs in category priority order, skipping categories with no matching template", () => {
    const r = assembleProposal({ ...base, rng: seededRng(1) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.text).toBe('Hello there,\n\nI saw "Build a store" and work with PHP, MySQL.\n\nBest regards');
      expect(r.paragraphs.map((p) => p.categoryId)).toEqual([11, 12, 10]);
      expect(r.unresolved).toEqual([]);
    }
  });

  it("picks one of several matching templates at random", () => {
    const more = [...templates, { id: 5, categoryId: 11, content: "Hi,", skillIds: [1] }];
    const used = new Set<number>();
    for (let seed = 1; seed <= 100; seed++) {
      const r = assembleProposal({ ...base, templates: more, rng: seededRng(seed) });
      if (r.ok) used.add(r.paragraphs[0]?.templateId ?? 0);
    }
    expect(used).toEqual(new Set([1, 5]));
  });

  it("skips an optional category some of the time but never a required one", () => {
    const optional = categories.map((c) => (c.id === 12 ? { ...c, includeInEveryBid: false } : c));
    let withIntro = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = assembleProposal({ ...base, categories: optional, rng: seededRng(seed) });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.paragraphs.some((p) => p.categoryId === 11)).toBe(true);
        expect(r.paragraphs.some((p) => p.categoryId === 10)).toBe(true);
        if (r.paragraphs.some((p) => p.categoryId === 12)) withIntro++;
      }
    }
    expect(withIntro).toBeGreaterThan(100);
    expect(withIntro).toBeLessThan(300);
  });

  it("reports 'no matching template' instead of producing an empty bid", () => {
    const r = assembleProposal({ ...base, templates: [{ id: 9, categoryId: 11, content: "x", skillIds: [99] }] });
    expect(r).toMatchObject({ ok: false, reason: "no_matching_template" });
  });

  it("a template with no skills matches nothing", () => {
    const r = assembleProposal({ ...base, templates: [{ id: 9, categoryId: 11, content: "x", skillIds: [] }] });
    expect(r).toMatchObject({ ok: false, reason: "no_matching_template" });
  });

  it("returns the skill failure for an excluded skill", () => {
    const r = assembleProposal({ ...base, accountSkills: [skill(1, "PHP"), skill(2, "MySQL", { state: "excluded" })] });
    expect(r).toMatchObject({ ok: false, reason: "excluded_skill" });
  });

  it("surfaces unresolved placeholders so the quality guard can block the bid", () => {
    const r = assembleProposal({ ...base, templates: [{ id: 1, categoryId: 11, content: "Dear {{client_nickname}}", skillIds: [1] }], rng: seededRng(1) });
    expect(r.ok && r.unresolved).toEqual(["{{client_nickname}}"]);
  });
});
