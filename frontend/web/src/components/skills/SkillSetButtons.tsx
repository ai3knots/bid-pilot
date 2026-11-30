import { Button, HStack, Text, Wrap } from "@chakra-ui/react";
import type { SkillSet } from "@/api/types";

/**
 * One button per skill set, labelled with how many of its skills the picker can actually use. Pressing one hands the usable skill ids
 * to `onPick`; the caller decides what that means (select them, add them, turn them on). A set with nothing usable is disabled.
 * `usable` is the ids the picker offers (a set keeps ids of skills a profile sync later dropped).
 */
export function SkillSetButtons({
  sets,
  usable,
  onPick,
  label = "Skill sets",
  disabled = false,
  testId = "skill-set-buttons",
}: {
  sets: SkillSet[];
  usable: ReadonlySet<number>;
  onPick: (skillIds: number[], set: SkillSet) => void;
  label?: string;
  disabled?: boolean;
  testId?: string;
}) {
  if (sets.length === 0) return null;
  return (
    <HStack gap={2} align="flex-start" flexWrap="wrap" data-testid={testId}>
      <Text fontSize="xs" color="fg.muted" pt={1} flexShrink={0}>
        {label}
      </Text>
      <Wrap gap={1.5} flex="1" minW={0}>
        {sets.map((set) => {
          const ids = set.skills.map((s) => s.skillId).filter((id) => usable.has(id));
          return (
            <Button
              key={set.id}
              type="button"
              size="xs"
              variant="subtle"
              colorPalette="brand"
              disabled={disabled || ids.length === 0}
              title={ids.length === set.skills.length ? undefined : `${set.skills.length - ids.length} of its skills are not available here`}
              onClick={() => onPick(ids, set)}
            >
              {set.name} ({ids.length})
            </Button>
          );
        })}
      </Wrap>
    </HStack>
  );
}
