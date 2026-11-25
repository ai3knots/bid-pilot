import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useMemo, useState } from "react";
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
    <div className="bp-skill-multi">
      <HStack mb={2} flexWrap="wrap" gap={2}>
        <Button size="xs" variant="outline" onClick={() => onChange(skills.map((s) => s.skillId))} disabled={!skills.length}>
          Check all
        </Button>
        <Button size="xs" variant="outline" onClick={() => onChange([])} disabled={!value.length}>
          Uncheck all
        </Button>
        <Text fontSize="xs" color="fg.muted">
          {value.length} selected
        </Text>
      </HStack>
      {skillSets.length > 0 && (
        <HStack mb={2} flexWrap="wrap" gap={1}>
          {skillSets.map((set) => (
            <Button key={set.id} size="xs" variant="subtle" colorPalette="teal" onClick={() => applySet(set)}>
              {set.name} ({set.skills.length})
            </Button>
          ))}
        </HStack>
      )}
      <Input size="sm" mb={2} placeholder="Filter skills…" aria-label="Filter skills" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="bp-skill-multi__list" style={{ maxHeight }}>
        {filtered.length === 0 && (
          <Text fontSize="sm" color="fg.muted" p={2}>
            No skills match.
          </Text>
        )}
        {filtered.map((s) => (
          <label key={s.skillId} className="bp-skill-multi__row">
            <Checkbox checked={selected.has(s.skillId)} onCheckedChange={() => toggle(s.skillId)}>
              {s.name}
            </Checkbox>
          </label>
        ))}
      </div>
    </div>
  );
}
