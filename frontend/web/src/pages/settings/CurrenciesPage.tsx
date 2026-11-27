import { Alert, Button, HStack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { ToggleGrid } from "@/components/ui/toggle-grid";
import { useCatalogs } from "@/hooks/useCatalogs";
import { useFilters } from "@/hooks/useFilters";

export function CurrenciesPage() {
  const { catalogs, error: catalogError } = useCatalogs();
  const { accountId, form, patch, loading, error, load } = useFilters("bid");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (form) setExcluded(new Set(form.excludeCurrencies.map((c) => c.toUpperCase())));
  }, [form]);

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
