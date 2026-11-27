import { Alert, Button, HStack, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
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
  const { catalogs, error: catalogError } = useCatalogs();
  const { accountId, form, patch, loading, error, load } = useFilters("bid");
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

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;
  const loadErr = error ?? catalogError;
  if (loadErr && (!form || !catalogs)) {
    return (
      <Alert.Root status="error" variant="subtle" rounded="md">
        <Alert.Indicator />
        <Alert.Content>
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Alert.Description fontSize="sm">{loadErr}</Alert.Description>
            <Button size="xs" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </HStack>
        </Alert.Content>
      </Alert.Root>
    );
  }
  if (!form || !catalogs) return <CardSkeleton count={1} />;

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
      <Stack gap={4}>
        <SettingsNotice>
          You will not see any project for these countries, and these projects will always be ignored when auto bidding is
          enabled.
        </SettingsNotice>

        <Tabs.Root
          value={tab}
          variant="line"
          colorPalette="brand"
          onValueChange={(d) => {
            if (d.value === "most" || d.value === "moderate" || d.value === "least") {
              setTab(d.value);
            }
          }}
        >
          <Tabs.List aria-label="Country activity" mb={3} flexWrap="wrap">
            {TABS.map((t) => (
              <Tabs.Trigger key={t.id} value={t.id} cursor="pointer">
                {t.label} ({byTier[t.id].length})
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>

        <ToggleGrid
          items={byTier[tab]}
          onChange={setOn}
          searchPlaceholder="Filter countries…"
          showSearch
        />
      </Stack>
    </SettingsCard>
  );
}
