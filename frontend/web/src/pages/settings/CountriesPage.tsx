import { Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { ToggleGrid } from "@/components/ui/toggle-grid";
import { useCatalogs } from "@/hooks/useCatalogs";
import { useFilters } from "@/hooks/useFilters";

type Tier = "most" | "moderate" | "least";

const TABS: { id: Tier; label: string }[] = [
  { id: "most", label: "Most active" },
  { id: "moderate", label: "Moderately active" },
  { id: "least", label: "Least active" },
];

export function CountriesPage() {
  const { catalogs } = useCatalogs();
  const { accountId, form, patch, loading } = useFilters("bid");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<Tier>("most");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (form) setExcluded(new Set(form.excludeCountries.map((c) => c.toUpperCase())));
  }, [form]);

  const byTier = useMemo(() => {
    const map: Record<Tier, { id: string; label: string; on: boolean }[]> = { most: [], moderate: [], least: [] };
    for (const c of catalogs?.countries ?? []) {
      const id = c.code.toUpperCase();
      const activity = (c.activity ?? "least") as Tier;
      map[activity].push({ id, label: c.name, on: !excluded.has(id) });
    }
    return map;
  }, [catalogs, excluded]);

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form || !catalogs) return <Text>Loading…</Text>;

  const setOn = (id: string, on: boolean) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    setSaving(true);
    await patch({ excludeCountries: [...excluded] });
    setSaving(false);
  };

  return (
    <SettingsCard title="Excluded Countries" onSubmit={() => void submit()} submitting={saving || loading}>
      <SettingsNotice>
        You will not see any project for these countries, and these projects will always be ignored when auto bidding is
        enabled.
      </SettingsNotice>
      <div className="bp-settings-tabs" role="tablist" aria-label="Country activity">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`bp-settings-tab ${tab === t.id ? "bp-settings-tab--active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ToggleGrid items={byTier[tab]} onChange={setOn} showSearch={false} />
    </SettingsCard>
  );
}
