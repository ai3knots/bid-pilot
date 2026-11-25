import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useMemo, useState } from "react";

export interface ToggleItem {
  id: string;
  label: string;
  /** When true the switch shows On (green). For exclusion lists this means “allowed”. */
  on: boolean;
}

/**
 * Dense On/Off grid matching Bidman: green On / red Off switches, Activate/Deactivate all
 * for the currently visible (filtered) rows.
 */
export function ToggleGrid({
  items,
  onChange,
  searchPlaceholder = "Filter…",
  showSearch = true,
  bulk = true,
}: {
  items: ToggleItem[];
  onChange: (id: string, on: boolean) => void;
  searchPlaceholder?: string;
  showSearch?: boolean;
  bulk?: boolean;
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((i) => i.label.toLowerCase().includes(needle) || i.id.toLowerCase().includes(needle));
  }, [items, q]);

  const setAll = (on: boolean) => {
    for (const i of filtered) onChange(i.id, on);
  };

  return (
    <div className="bp-toggle-grid">
      {(showSearch || bulk) && (
        <HStack mb={3} flexWrap="wrap" gap={2}>
          {showSearch && (
            <Input aria-label="Filter list" placeholder={searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} maxW="280px" />
          )}
          {bulk && (
            <>
              <Button size="sm" className="bp-bulk-btn" onClick={() => setAll(true)}>
                Activate all
              </Button>
              <Button size="sm" className="bp-bulk-btn" onClick={() => setAll(false)}>
                Deactivate all
              </Button>
            </>
          )}
          <Text fontSize="sm" color="fg.muted">
            {filtered.filter((i) => i.on).length} / {filtered.length} on
          </Text>
        </HStack>
      )}
      <div className="bp-toggle-grid__list">
        {filtered.map((i) => (
          <button
            key={i.id}
            type="button"
            className={`bp-switch-row ${i.on ? "bp-switch-row--on" : "bp-switch-row--off"}`}
            aria-pressed={i.on}
            aria-label={`${i.label} ${i.on ? "On" : "Off"}`}
            onClick={() => onChange(i.id, !i.on)}
          >
            <span className={`bp-switch ${i.on ? "bp-switch--on" : "bp-switch--off"}`} aria-hidden>
              {i.on ? "On" : "Off"}
            </span>
            <span className="bp-switch-row__label">{i.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
