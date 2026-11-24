// Bid quality guard (PRD FR-084, Technical Architecture section 7). Pure.
// Every proposal passes these checks before it is sent. Freelancer restricts low-quality bids and reviewers
// complain about spammy automated ones, so a failed check blocks sending rather than warning.

export type IssueCode = "UNRESOLVED_WILDCARD" | "TOO_SHORT" | "TOO_LONG" | "FOREIGN_LINK" | "LEAKED_PROMPT" | "TOO_SIMILAR" | "EMPTY";

export interface QualityIssue {
  code: IssueCode;
  message: string;
}

export interface QualityOptions {
  minWords?: number;
  maxWords?: number;
  /** Links the user may include: their portfolio links and any link written into their own templates. Any other URL fails. */
  allowedLinks?: readonly string[];
  /** The account's recent bid texts, newest first, to catch near-duplicates. */
  recentBids?: readonly string[];
  /** Highest allowed similarity (0 to 1, Jaccard over 3-word shingles) to any recent bid. */
  maxSimilarity?: number;
  /** How many of `recentBids` to compare against. */
  compareLast?: number;
}

export interface QualityResult {
  ok: boolean;
  issues: QualityIssue[];
}

const WILDCARD_LEFTOVER = /\{\{[^}]*\}\}/;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const LEAK_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bas an ai\b/i, label: "mentions being an AI" },
  { re: /\bas a (large )?language model\b/i, label: "mentions being a language model" },
  { re: /\bi(?:'m|’m| am) unable to (?:help|assist|comply|write)\b/i, label: "reads like a refusal" },
  { re: /\bi (?:can(?:'|’)?t|cannot|can not) (?:help|assist|comply|write)\b/i, label: "reads like a refusal" },
  { re: /^\s*(sure|certainly|of course)[,!.]/i, label: "starts like a chat reply" },
  { re: /\bhere('s| is) (the|your|a) (proposal|bid|cover letter)\b/i, label: "contains assistant framing" },
  { re: /<\/?(project|profile)>/i, label: "contains prompt delimiters" },
  { re: /^\s*(system|user|assistant)\s*:/im, label: "contains role labels" },
  { re: /\bignore (all |any )?(previous|prior|above) instructions\b/i, label: "repeats an injection phrase" },
  { re: /\buntrusted data\b/i, label: "contains prompt text" },
];

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** Lower-cases the host, drops the scheme, "www." and trailing punctuation or slash, so equal links compare equal. */
export function normalizeLink(link: string): string {
  return link
    .trim()
    .replace(/[.,;:!?]+$/, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function shingles(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  if (words.length < 3) {
    if (words.length) out.add(words.join(" "));
    return out;
  }
  for (let i = 0; i <= words.length - 3; i++) out.add(words.slice(i, i + 3).join(" "));
  return out;
}

/** Jaccard similarity of two texts over 3-word shingles: 0 means nothing in common, 1 means identical wording. */
export function similarity(a: string, b: string): number {
  const sa = shingles(a);
  const sb = shingles(b);
  if (!sa.size || !sb.size) return 0;
  let shared = 0;
  for (const s of sa) if (sb.has(s)) shared++;
  return shared / (sa.size + sb.size - shared);
}

export function checkProposalQuality(text: string, options: QualityOptions = {}): QualityResult {
  const issues: QualityIssue[] = [];
  const add = (code: IssueCode, message: string) => issues.push({ code, message });

  if (!text.trim()) {
    add("EMPTY", "The proposal is empty.");
    return { ok: false, issues };
  }

  if (WILDCARD_LEFTOVER.test(text)) add("UNRESOLVED_WILDCARD", "The text still contains an unresolved {{placeholder}}.");

  const words = countWords(text);
  const { minWords = 20, maxWords = 600 } = options;
  if (words < minWords) add("TOO_SHORT", `${words} words is below the minimum of ${minWords}.`);
  if (words > maxWords) add("TOO_LONG", `${words} words is above the maximum of ${maxWords}.`);

  const allowed = new Set((options.allowedLinks ?? []).map(normalizeLink));
  const foreign = [...new Set((text.match(URL_PATTERN) ?? []).map(normalizeLink))].filter((l) => !allowed.has(l));
  if (foreign.length) add("FOREIGN_LINK", `Contains ${foreign.length} link(s) that are not the user's own.`);

  const leak = LEAK_PATTERNS.find((p) => p.re.test(text));
  if (leak) add("LEAKED_PROMPT", `The text ${leak.label}.`);

  const { recentBids = [], maxSimilarity = 0.85, compareLast = 20 } = options;
  let highest = 0;
  for (const previous of recentBids.slice(0, compareLast)) highest = Math.max(highest, similarity(text, previous));
  if (highest > maxSimilarity) add("TOO_SIMILAR", `Wording is ${Math.round(highest * 100)}% similar to a recent bid (limit ${Math.round(maxSimilarity * 100)}%).`);

  return { ok: issues.length === 0, issues };
}
