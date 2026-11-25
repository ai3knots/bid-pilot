import { describe, expect, it } from "vitest";
import { catalogs } from "../../src/modules/meta/index.js";
import { AI_WILDCARDS, BASIC_WILDCARDS, findWildcards, resolveWildcards } from "../../src/modules/proposals/index.js";

const ctx = { projectTitle: "Build a shop", jobSkills: ["PHP", "MySQL"], matchingSkills: ["PHP"], country: "Germany" };

describe("wildcards written as their labels", () => {
  it("accepts the label form the chips show, the key form, any case, and uneven spacing", () => {
    for (const written of ["{{Project Title}}", "{{project_title}}", "{{ PROJECT TITLE }}", "{{project  title}}", "{{Project\tTitle}}"]) {
      expect(resolveWildcards(`Hi: ${written}`, ctx), written).toEqual({ text: "Hi: Build a shop", unresolved: [] });
    }
  });

  it("resolves every wildcard in its label form", () => {
    const text = "{{Project Title}} | {{Job Skills}} | {{Matching Job Skills}} | {{Country}} | {{Owner First Name}} | {{Owner Full Name}}";
    expect(resolveWildcards(text, ctx).text).toBe("Build a shop | PHP, MySQL | PHP | Germany | there | there");
  });

  it("finds the same key whichever way it is written, so saving a template checks the right thing", () => {
    expect(findWildcards("{{Project Title}} and {{project_title}} and {{Matching Job Skills}} and {{Nope Here}}")).toEqual(["project_title", "project_title", "matching_job_skills", "nope_here"]);
  });

  it("leaves an unknown label unresolved and reports it as written, and does not swallow text around it", () => {
    const r = resolveWildcards("a {{Client Budget}} b {{Country}} c", ctx);
    expect(r.text).toBe("a {{Client Budget}} b Germany c");
    expect(r.unresolved).toEqual(["{{Client Budget}}"]);
  });

  it("does not let a project title that looks like a wildcard trigger a second substitution", () => {
    expect(resolveWildcards("{{Project Title}}", { ...ctx, projectTitle: "{{Country}} wanted" }).text).toBe("{{Country}} wanted");
  });

  it("keeps portfolio links to AI templates", () => {
    expect(resolveWildcards("{{Portfolio Links}}", { ...ctx, portfolioLinks: ["https://x.example"] }).unresolved).toEqual(["{{Portfolio Links}}"]);
    expect(resolveWildcards("{{Portfolio Links}}", { ...ctx, portfolioLinks: ["https://x.example"] }, { allowed: AI_WILDCARDS }).text).toBe("https://x.example");
  });
});

describe("the reference lists", () => {
  const c = catalogs();

  it("lists every wildcard with its token, and says which kinds of template may use it", () => {
    expect(c.wildcards.items.map((i) => i.token)).toEqual(["{{Project Title}}", "{{Owner Full Name}}", "{{Owner First Name}}", "{{Job Skills}}", "{{Matching Job Skills}}", "{{Country}}", "{{Portfolio Links}}"]);
    expect(c.wildcards.items.find((i) => i.key === "portfolio_links")).toMatchObject({ basic: false, ai: true });
    expect(c.wildcards.items.filter((i) => i.basic).map((i) => i.key)).toEqual([...BASIC_WILDCARDS]);
    // Every token it offers is one the parser accepts.
    for (const i of c.wildcards.items) expect(findWildcards(i.token), i.token).toEqual([i.key]);
  });

  it("lists the countries by their codes, with real names, sorted, with no repeats", () => {
    expect(c.countries.length).toBeGreaterThanOrEqual(245);
    expect(new Set(c.countries.map((x) => x.code)).size).toBe(c.countries.length);
    for (const x of c.countries) {
      expect(x.code, x.code).toMatch(/^[A-Z]{2}$/);
      if (x.code !== "XK") expect(x.name, x.code).not.toBe(x.code); // the runtime knows the name
    }
    expect(c.countries.find((x) => x.code === "PK")?.name).toBe("Pakistan");
    expect(c.countries.find((x) => x.code === "US")?.name).toBe("United States");
    expect(c.countries.map((x) => x.name)).toEqual([...c.countries.map((x) => x.name)].sort((a, b) => a.localeCompare(b)));
  });

  it("lists the languages and currencies in the forms the filters accept", () => {
    expect(c.languages.find((x) => x.code === "es")?.name).toBe("Spanish");
    expect(c.languages.every((x) => /^[a-z]{2,3}$/.test(x.code))).toBe(true);
    expect(c.currencies.map((x) => x.code).sort()).toEqual(["AUD", "CAD", "EUR", "GBP", "HKD", "INR", "NZD", "SGD", "USD"]);
    expect(c.currencies.find((x) => x.code === "INR")?.name).toMatch(/rupee/i);
  });

  it("is built once", () => {
    expect(catalogs()).toBe(c);
  });
});
