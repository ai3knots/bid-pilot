import { Button, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { PriceRule, PricingSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SaveBar } from "@/components/ui/save-bar";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function BidPricePage() {
  const { accountId } = useAccount();
  const [settings, setSettings] = useState<PricingSettings>({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  const [rules, setRules] = useState<PriceRule[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, r] = await Promise.all([
      api<PricingSettings>(`/accounts/${accountId}/pricing`),
      api<PriceRule[]>(`/accounts/${accountId}/pricing/price-rules`),
    ]);
    setSettings(s.data);
    setRules(r.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const saveSettings = async () => {
    if (accountId == null) return;
    if (settings.lowerPct > settings.higherPct) {
      toaster.create({ title: "Lower % must be ≤ higher %", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing`, { method: "PUT", json: settings });
      toaster.create({ title: "Pricing saved", type: "success" });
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
      if (r.budgetMinUsd > r.budgetMaxUsd) {
        toaster.create({ title: "Each rule needs min budget ≤ max budget", type: "warning" });
        return;
      }
      if (r.priceUsd <= 0) {
        toaster.create({ title: "Price must be greater than 0", type: "warning" });
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing/price-rules`, { method: "PUT", json: { rules } });
      toaster.create({ title: "Price rules saved", type: "success" });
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
      <PageHeader title="Bid Price" description="Percentage of project budget and fixed price rules by budget tier." />
      <Surface mb={4}>
        <Stack gap={3} maxW="md">
          <label className="text-sm font-medium">
            Lower %
            <Input type="number" mt={1} value={settings.lowerPct} onChange={(e) => setSettings({ ...settings, lowerPct: Number(e.target.value) })} />
          </label>
          <label className="text-sm font-medium">
            Higher %
            <Input type="number" mt={1} value={settings.higherPct} onChange={(e) => setSettings({ ...settings, higherPct: Number(e.target.value) })} />
          </label>
          <Text fontSize="xs" color="fg.muted">
            Default period days is edited on Project Period (kept in sync with the same pricing settings object).
          </Text>
          <SaveBar loading={busy} onSave={() => void saveSettings()} />
        </Stack>
      </Surface>
      <Surface>
        <Text fontWeight="600" mb={2}>
          Budget tiers
        </Text>
        {rules.map((r, i) => (
          <Stack key={i} direction="row" gap={2} mb={2} flexWrap="wrap" align="center">
            <select
              className="rounded-md border px-2 py-1 text-sm"
              value={r.projectType}
              onChange={(e) =>
                setRules((prev) => prev.map((x, j) => (j === i ? { ...x, projectType: e.target.value as "fixed" | "hourly" } : x)))
              }
            >
              <option value="fixed">fixed</option>
              <option value="hourly">hourly</option>
            </select>
            <Input
              w="100px"
              type="number"
              aria-label={`Rule ${i + 1} min`}
              value={r.budgetMinUsd}
              onChange={(e) => setRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMinUsd: Number(e.target.value) } : x)))}
            />
            <Text>–</Text>
            <Input
              w="100px"
              type="number"
              aria-label={`Rule ${i + 1} max`}
              value={r.budgetMaxUsd}
              onChange={(e) => setRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMaxUsd: Number(e.target.value) } : x)))}
            />
            <Text>→</Text>
            <Input
              w="100px"
              type="number"
              aria-label={`Rule ${i + 1} price`}
              value={r.priceUsd}
              onChange={(e) => setRules((prev) => prev.map((x, j) => (j === i ? { ...x, priceUsd: Number(e.target.value) } : x)))}
            />
            <Button size="xs" variant="outline" colorPalette="red" onClick={() => setRules((prev) => prev.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Stack>
        ))}
        <Button
          size="sm"
          variant="outline"
          mb={3}
          onClick={() => setRules((prev) => [...prev, { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 100, priceUsd: 50 }])}
        >
          Add rule
        </Button>
        <Button colorPalette="teal" loading={busy} onClick={() => void saveRules()}>
          Save price rules
        </Button>
      </Surface>
    </>
  );
}
