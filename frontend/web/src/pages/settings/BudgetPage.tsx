import { Alert, Button, HStack, List, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { useFilters } from "@/hooks/useFilters";

export function BudgetPage() {
  const { accountId, form, patch, loading, error, load } = useFilters("bid");
  const [minFixed, setMinFixed] = useState(30);
  const [minHourly, setMinHourly] = useState(10);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setMinFixed(form.minFixedUsd);
    setMinHourly(form.minHourlyUsd);
  }, [form]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;
  if (error && !form) {
    return (
      <Alert.Root status="error" variant="subtle" rounded="md">
        <Alert.Indicator />
        <Alert.Content>
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Alert.Description fontSize="sm">{error}</Alert.Description>
            <Button size="xs" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </HStack>
        </Alert.Content>
      </Alert.Root>
    );
  }
  if (!form) return <CardSkeleton count={1} />;

  return (
    <SettingsCard
      title="Project Budget"
      submitting={saving || loading}
      onSubmit={() => {
        setSaving(true);
        void patch({ minFixedUsd: minFixed, minHourlyUsd: minHourly }).finally(() => setSaving(false));
      }}
    >
      <Stack gap={5}>
        <SettingsNotice>
          <List.Root ps={4} gap={1}>
            <List.Item>
              You will only see those projects whose minimum budget is equal or greater than your entered values.
            </List.Item>
            <List.Item>
              Base currency is USD. For other currencies, budget will be converted as per latest conversion rate.
            </List.Item>
          </List.Root>
        </SettingsNotice>

        <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4} maxW="600px">
          <Field label="Min fixed budget (USD)">
            <UnitNumberInput
              id="min-fixed"
              aria-label="Min fixed budget"
              min={0}
              prefix="$"
              unit="USD"
              value={minFixed}
              onValueChange={(v) => setMinFixed(v ?? 0)}
            />
          </Field>
          <Field label="Min hourly budget (USD)">
            <UnitNumberInput
              id="min-hourly"
              aria-label="Min hourly budget"
              min={0}
              prefix="$"
              unit="USD/hr"
              value={minHourly}
              onValueChange={(v) => setMinHourly(v ?? 0)}
            />
          </Field>
        </SimpleGrid>
      </Stack>
    </SettingsCard>
  );
}
