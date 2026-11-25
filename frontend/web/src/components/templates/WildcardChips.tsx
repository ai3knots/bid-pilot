import { Button, HStack, Text } from "@chakra-ui/react";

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
    <div className="bp-wildcard-chips">
      <Text fontSize="xs" color="fg.muted" mb={1}>
        Insert wildcard
      </Text>
      <HStack flexWrap="wrap" gap={1}>
        {chips.map((c) => (
          <Button key={c.key} size="xs" variant="outline" onClick={() => onInsert(`{{${c.key}}}`)}>
            {c.label}
          </Button>
        ))}
      </HStack>
    </div>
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
