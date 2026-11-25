import { Button, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { PeriodRule, PricingSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SaveBar } from "@/components/ui/save-bar";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function PeriodPage() {
  const { accountId } = useAccount();
  const [settings, setSettings] = useState<PricingSettings>({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  const [rules, setRules] = useState<PeriodRule[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, r] = await Promise.all([
      api<PricingSettings>(`/accounts/${accountId}/pricing`),
      api<PeriodRule[]>(`/accounts/${accountId}/pricing/period-rules`),
    ]);
    setSettings(s.data);
    setRules(r.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const saveDefault = async () => {
    if (accountId == null) return;
    setBusy(true);
    try {
      // Backend requires full pricing settings on PUT
      await api(`/accounts/${accountId}/pricing`, {
        method: "PUT",
        json: {
          lowerPct: settings.lowerPct,
          higherPct: settings.higherPct,
          defaultPeriodDays: settings.defaultPeriodDays,
        },
      });
      toaster.create({ title: "Default period saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const saveRules = async () => {
    if (accountId == null) return;
    for (const r of rules) {
      if (r.lowerPriceUsd > r.higherPriceUsd) {
        toaster.create({ title: "Each rule needs lower price ≤ higher price", type: "warning" });
        return;
      }
      if (r.days < 1) {
        toaster.create({ title: "Days must be at least 1", type: "warning" });
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing/period-rules`, { method: "PUT", json: { rules } });
      toaster.create({ title: "Period rules saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <>
      <PageHeader title="Project Period" description="Map bid amount ranges to delivery period (days)." />
      <Surface mb={4}>
        <label className="text-sm font-medium">
          Default period (days)
          <Input
            type="number"
            mt={1}
            maxW="160px"
            value={settings.defaultPeriodDays}
            onChange={(e) => setSettings({ ...settings, defaultPeriodDays: Number(e.target.value) })}
          />
        </label>
        <SaveBar loading={busy} onSave={() => void saveDefault()} saveLabel="Save default" />
      </Surface>
      <Surface>
        <Text fontWeight="600" mb={2}>
          Price → days tiers
        </Text>
        {rules.map((r, i) => (
          <Stack key={i} direction="row" gap={2} mb={2} flexWrap="wrap" align="center">
            <Input
              w="110px"
              type="number"
              value={r.lowerPriceUsd}
              onChange={(e) => setRules((p) => p.map((x, j) => (j === i ? { ...x, lowerPriceUsd: Number(e.target.value) } : x)))}
            />
            <Text>–</Text>
            <Input
              w="110px"
              type="number"
              value={r.higherPriceUsd}
              onChange={(e) => setRules((p) => p.map((x, j) => (j === i ? { ...x, higherPriceUsd: Number(e.target.value) } : x)))}
            />
            <Text>→</Text>
            <Input
              w="90px"
              type="number"
              value={r.days}
              onChange={(e) => setRules((p) => p.map((x, j) => (j === i ? { ...x, days: Number(e.target.value) } : x)))}
            />
            <Text fontSize="sm">days</Text>
            <Button size="xs" variant="outline" colorPalette="red" onClick={() => setRules((p) => p.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Stack>
        ))}
        <Button
          size="sm"
          variant="outline"
          mb={3}
          onClick={() => setRules((p) => [...p, { lowerPriceUsd: 0, higherPriceUsd: 100, days: 7 }])}
        >
          Add rule
        </Button>
        <Button colorPalette="teal" loading={busy} onClick={() => void saveRules()}>
          Save period rules
        </Button>
      </Surface>
    </>
  );
}
