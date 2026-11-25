// Wildcard resolution for proposal templates (PRD FR-042, FR-054). Pure.
//
// Syntax: {{key}} (spaces inside the braces are tolerated, keys are case-insensitive). The PRD names the wildcards
// but not their syntax; this one is an assumption and the UI chips in FR-043 insert exactly these strings.
import { sanitizeText } from "../../shared/domain/sanitize.js";

export const WILDCARD_KEYS = [
  "project_title",
  "owner_full_name",
  "owner_first_name",
  "job_skills",
  "matching_job_skills",
  "country",
  "portfolio_links",
] as const;
export type WildcardKey = (typeof WILDCARD_KEYS)[number];

/** Basic templates cannot use portfolio_links; only AI templates have a portfolio field (FR-053, FR-054). */
export const BASIC_WILDCARDS: readonly WildcardKey[] = WILDCARD_KEYS.filter((k) => k !== "portfolio_links");
export const AI_WILDCARDS: readonly WildcardKey[] = WILDCARD_KEYS;

/** Labels for the clickable chips (FR-043). */
export const WILDCARD_LABELS: Record<WildcardKey, string> = {
  project_title: "Project Title",
  owner_full_name: "Owner Full Name",
  owner_first_name: "Owner First Name",
  job_skills: "Job Skills",
  matching_job_skills: "Matching Job Skills",
  country: "Country",
  portfolio_links: "Portfolio Links",
};

export interface WildcardContext {
  projectTitle: string;
  jobSkills: readonly string[];
  matchingSkills: readonly string[];
  /** Client country; undefined when the details call did not return one. */
  country?: string | undefined;
  portfolioLinks?: readonly string[] | undefined;
  /**
   * Freelancer's API returns no client name, id or username (PRD FR-042a), so both owner wildcards resolve to this
   * text. Default "there", so "Hi {{owner_first_name}}," reads "Hi there,". The PRD example is "Hello,"; this is
   * configurable because the PRD does not say whether the fallback replaces the name or the whole greeting.
   */
  ownerNameFallback?: string | undefined;
}

export interface ResolveOptions {
  allowed?: readonly WildcardKey[];
}

export interface ResolveResult {
  text: string;
  /** Placeholders left in the text: unknown keys, keys not allowed here, or keys with no value. Block sending if any. */
  unresolved: string[];
}

// A key is written either as {{project_title}} or as its label {{Project Title}}, the way the wildcard chips show it
// (a template copied from another tool uses the label form). Case and the gaps between words do not matter.
const PATTERN = /\{\{\s*([A-Za-z0-9_]+(?:[ \t]+[A-Za-z0-9_]+)*)\s*\}\}/g;

/** "Project  Title" and "project_title" are the same key. */
const keyOf = (raw: string): string => raw.trim().toLowerCase().replace(/[ \t]+/g, "_");

function valueFor(key: WildcardKey, ctx: WildcardContext): string | undefined {
  switch (key) {
    case "project_title":
      return ctx.projectTitle ? sanitizeText(ctx.projectTitle, 200) : undefined;
    case "owner_full_name":
    case "owner_first_name":
      return ctx.ownerNameFallback ?? "there";
    case "job_skills":
      return ctx.jobSkills.length ? ctx.jobSkills.map((s) => sanitizeText(s, 60)).join(", ") : undefined;
    case "matching_job_skills":
      return ctx.matchingSkills.length ? ctx.matchingSkills.map((s) => sanitizeText(s, 60)).join(", ") : undefined;
    case "country":
      return ctx.country ? sanitizeText(ctx.country, 60) : undefined;
    case "portfolio_links":
      return ctx.portfolioLinks?.length ? ctx.portfolioLinks.join("\n") : undefined;
  }
}

/**
 * Replaces wildcards in one pass: substituted values are never scanned again, so a project title that itself
 * contains "{{country}}" cannot trigger a second substitution. Values come from strangers (project titles), so they
 * are stripped of control characters.
 */
export function resolveWildcards(template: string, ctx: WildcardContext, options: ResolveOptions = {}): ResolveResult {
  const allowed = new Set<string>(options.allowed ?? BASIC_WILDCARDS);
  const unresolved: string[] = [];
  const text = template.replace(PATTERN, (whole, rawKey: string) => {
    const key = keyOf(rawKey);
    if (!allowed.has(key)) {
      unresolved.push(whole);
      return whole;
    }
    const value = valueFor(key as WildcardKey, ctx);
    if (value === undefined) {
      unresolved.push(whole);
      return whole;
    }
    return value;
  });
  return { text, unresolved };
}

/** Wildcard keys used by a template, for validation when it is saved. Unknown keys are returned too. */
export function findWildcards(template: string): string[] {
  return [...template.matchAll(PATTERN)].map((m) => keyOf(m[1] ?? ""));
}
