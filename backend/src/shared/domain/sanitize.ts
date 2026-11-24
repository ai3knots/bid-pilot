/**
 * Project titles and descriptions come from strangers. Strip control characters (they can corrupt terminals and
 * log viewers) and collapse whitespace before text is logged or shown in diagnostics.
 */
export function sanitizeText(input: unknown, maxLength = 200): string {
  // Only primitives are stringified: an object would become "[object Object]", which is useless in a log.
  const text = typeof input === "string" ? input : typeof input === "number" || typeof input === "boolean" || typeof input === "bigint" ? String(input) : "";
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}
