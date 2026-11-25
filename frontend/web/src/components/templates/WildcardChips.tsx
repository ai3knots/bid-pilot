import { Button, Stack, Text, Wrap } from "@chakra-ui/react";

/** Basic template wildcards (no portfolio_links). AI templates can pass `ai` for the extra chip. */

export const BASIC_WILDCARD_CHIPS = [
  { key: "project_title", label: "Project Title" },
  { key: "owner_full_name", label: "Owner Full Name" },
  { key: "owner_first_name", label: "Owner First Name" },
  { key: "job_skills", label: "Job Skills" },
  { key: "matching_job_skills", label: "Matching Job Skills" },
  { key: "country", label: "Country" },
] as const;

export const AI_WILDCARD_CHIPS = [...BASIC_WILDCARD_CHIPS, { key: "portfolio_links", label: "Portfolio Links" }] as const;

export function WildcardChips({
  variant = "basic",
  onInsert,
}: {
  variant?: "basic" | "ai";
  onInsert: (token: string) => void;
}) {
  const chips = variant === "ai" ? AI_WILDCARD_CHIPS : BASIC_WILDCARD_CHIPS;
  return (
    <Stack gap={1.5}>
      <Text fontSize="xs" fontWeight="medium" color="fg.muted">
        Insert wildcard
      </Text>
      <Wrap gap={1.5}>
        {chips.map((c) => (
          <Button
            key={c.key}
            type="button"
            size="xs"
            variant="outline"
            colorPalette="brand"
            fontFamily="mono"
            onClick={() => onInsert(`{{${c.key}}}`)}
          >
            {c.label}
          </Button>
        ))}
      </Wrap>
    </Stack>
  );
}

/** Insert text at cursor (or append) in a controlled textarea. */
export function insertAtCursor(
  value: string,
  insertion: string,
  selectionStart: number | null | undefined,
  selectionEnd: number | null | undefined,
): { next: string; caret: number } {
  const start = selectionStart ?? value.length;
  const end = selectionEnd ?? start;
  const next = value.slice(0, start) + insertion + value.slice(end);
  return { next, caret: start + insertion.length };
}
