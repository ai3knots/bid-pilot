import { AI_WILDCARD_CHIPS } from "@/components/templates/WildcardChips";

const PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;

export type TextPart = { kind: "text"; text: string } | { kind: "wildcard"; raw: string; label: string | null };

const normalise = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "_");
const labelByKey = new Map<string, string>(AI_WILDCARD_CHIPS.map((c) => [c.key, c.label]));

/** Splits template text into plain text and `{{wildcards}}`. A wildcard we know carries its label; an unknown one carries null. */
export function splitWildcards(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ kind: "text", text: text.slice(last, at) });
    parts.push({ kind: "wildcard", raw: m[0], label: labelByKey.get(normalise(m[1] ?? "")) ?? null });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
