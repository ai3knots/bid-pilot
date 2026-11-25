import { Box, Button, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

interface Settings {
  lowerPct: number;
  higherPct: number;
  defaultPeriodDays: number;
}
interface PriceRule {
  projectType: string;
  budgetMinUsd: number;
  budgetMaxUsd: number;
  priceUsd: number;
}
interface PeriodRule {
  lowerPriceUsd: number;
  higherPriceUsd: number;
  days: number;
}
interface BudgetTier {
  key: string;
  label: string;
  projectType: string;
}

export function PricingPage() {
  const { accountId } = useAccount();
  const [settings, setSettings] = useState<Settings>({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  const [priceRules, setPriceRules] = useState<PriceRule[]>([]);
  const [periodRules, setPeriodRules] = useState<PeriodRule[]>([]);
  const [tiers, setTiers] = useState<BudgetTier[]>([]);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, p, per, t] = await Promise.all([
      api<Settings>(`/accounts/${accountId}/pricing`),
      api<PriceRule[]>(`/accounts/${accountId}/pricing/price-rules`),
      api<PeriodRule[]>(`/accounts/${accountId}/pricing/period-rules`),
      api<BudgetTier[]>(`/accounts/${accountId}/pricing/budget-tiers`),
    ]);
    setSettings(s.data);
    setPriceRules(p.data);
    setPeriodRules(per.data);
    setTiers(t.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const saveSettings = async () => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/pricing`, { method: "PUT", json: settings });
      toaster.create({ title: "Pricing saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    }
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <Heading size="md">Pricing & period</Heading>
      <Box bg="white" borderWidth="1px" rounded="md" p={4} className="grid gap-3 max-w-md">
        <label className="text-sm">
          Lower %
          <Input type="number" mt={1} value={settings.lowerPct} onChange={(e) => setSettings({ ...settings, lowerPct: Number(e.target.value) })} />
        </label>
        <label className="text-sm">
          Higher %
          <Input type="number" mt={1} value={settings.higherPct} onChange={(e) => setSettings({ ...settings, higherPct: Number(e.target.value) })} />
        </label>
        <label className="text-sm">
          Default period (days)
          <Input
            type="number"
            mt={1}
            value={settings.defaultPeriodDays}
            onChange={(e) => setSettings({ ...settings, defaultPeriodDays: Number(e.target.value) })}
          />
        </label>
        <Button colorPalette="teal" onClick={() => void saveSettings()}>
          Save settings
        </Button>
      </Box>
      <Box>
        <Text fontWeight="semibold">Budget tiers (reference)</Text>
        {tiers.map((t) => (
          <Text key={t.key} fontSize="sm">
            {t.label} ({t.projectType})
          </Text>
        ))}
      </Box>
      <Box>
        <Text fontWeight="semibold">Price rules ({priceRules.length})</Text>
        {priceRules.map((r, i) => (
          <Text key={i} fontSize="sm">
            {r.projectType} USD {r.budgetMinUsd}–{r.budgetMaxUsd} → {r.priceUsd}
          </Text>
        ))}
      </Box>
      <Box>
        <Text fontWeight="semibold">Period rules ({periodRules.length})</Text>
        {periodRules.map((r, i) => (
          <Text key={i} fontSize="sm">
            Bid USD {r.lowerPriceUsd}–{r.higherPriceUsd} → {r.days} days
          </Text>
        ))}
      </Box>
    </Stack>
  );
}
