import { Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { ToggleGrid } from "@/components/ui/toggle-grid";
import { useCatalogs } from "@/hooks/useCatalogs";
import { useFilters } from "@/hooks/useFilters";

export function CurrenciesPage() {
  const { catalogs } = useCatalogs();
  const { accountId, form, patch, loading } = useFilters("bid");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (form) setExcluded(new Set(form.excludeCurrencies.map((c) => c.toUpperCase())));
  }, [form]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;
  if (!form || !catalogs) return <CardSkeleton count={1} />;

  const items = catalogs.currencies.map((c) => ({
    id: c.code.toUpperCase(),
    label: `${c.name} (${c.code.toUpperCase()})`,
    on: !excluded.has(c.code.toUpperCase()),
  }));

  const setOn = (id: string, on: boolean) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <SettingsCard
      title="Excluded Currencies"
      submitting={saving || loading}
      onSubmit={() => {
        setSaving(true);
        void patch({ excludeCurrencies: [...excluded] }).finally(() => setSaving(false));
      }}
    >
      <ToggleGrid
        items={items}
        onChange={setOn}
        searchPlaceholder="Filter currencies…"
        showSearch
      />
    </SettingsCard>
  );
}
