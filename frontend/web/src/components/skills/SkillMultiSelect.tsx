import { Box, Button, HStack, Input, InputGroup, Stack, Text, Wrap } from "@chakra-ui/react";
import { useId, useMemo, useState } from "react";
import { LuSearch } from "react-icons/lu";
import { Checkbox } from "@/components/ui/checkbox";

export interface SelectableSkill {
  skillId: number;
  name: string;
}

export interface SelectableSkillSet {
  id: number;
  name: string;
  skills: { skillId: number; name: string }[];
}

/** Multi-select for included skills with Check all / Uncheck / skill-set quick apply (PRD FR-044). */
export function SkillMultiSelect({
  skills,
  skillSets = [],
  value,
  onChange,
  maxHeight = 220,
}: {
  skills: SelectableSkill[];
  skillSets?: SelectableSkillSet[];
  value: number[];
  onChange: (ids: number[]) => void;
  maxHeight?: number;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const selected = useMemo(() => new Set(value), [value]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return skills;
    return skills.filter((s) => s.name.toLowerCase().includes(needle));
  }, [skills, q]);

  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  const applySet = (set: SelectableSkillSet) => {
    const next = new Set(selected);
    for (const s of set.skills) next.add(s.skillId);
    onChange([...next]);
  };

  return (
    <Stack gap={2.5}>
      <HStack flexWrap="wrap" gap={2}>
        <Button type="button" size="xs" variant="outline" onClick={() => onChange(skills.map((s) => s.skillId))} disabled={!skills.length}>
          Check all
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={() => onChange([])} disabled={!value.length}>
          Uncheck all
        </Button>
        <Text fontSize="xs" color="fg.muted" className="tabular-nums">
          {value.length} selected
        </Text>
      </HStack>
      {skillSets.length > 0 ? (
        <Wrap gap={1.5}>
          {skillSets.map((set) => (
            <Button type="button" key={set.id} size="xs" variant="subtle" colorPalette="brand" onClick={() => applySet(set)}>
              {set.name} ({set.skills.length})
            </Button>
          ))}
        </Wrap>
      ) : null}
      <InputGroup startElement={<LuSearch size={14} />}>
        <Input
          id={`${uid}-search`}
          size="sm"
          placeholder="Filter skills…"
          aria-label="Filter skills"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          bg="bg.panel"
        />
      </InputGroup>
      <Box
        maxH={typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight}
        overflowY="auto"
        borderWidth="1px"
        borderColor="border"
        rounded="md"
        bg="bg.panel"
        p={1.5}
      >
        {filtered.length === 0 ? (
          <Text fontSize="sm" color="fg.muted" p={2}>
            No skills match.
          </Text>
        ) : (
          <Stack gap={0.5}>
            {filtered.map((s) => {
              const checked = selected.has(s.skillId);
              return (
                <Box
                  key={s.skillId}
                  className="bp-skill-multi__row"
                  px={2}
                  py={1}
                  rounded="sm"
                  bg={checked ? "brand.subtle" : "transparent"}
                  _hover={{ bg: checked ? "brand.subtle" : "bg.subtle" }}
                >
                  <Checkbox
                    size="sm"
                    w="full"
                    cursor="pointer"
                    ids={{ hiddenInput: `${uid}-skill-${s.skillId}` }}
                    checked={checked}
                    onCheckedChange={() => toggle(s.skillId)}
                  >
                    <Text fontSize="sm" color="fg">
                      {s.name}
                    </Text>
                  </Checkbox>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
