import { Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { BudgetTier, CurrencyPriceRule, PriceRule, PricingSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SaveBar } from "@/components/ui/save-bar";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

const TIER_CURRENCIES = ["USD", "GBP", "EUR", "AUD", "CAD", "INR", "NZD", "SGD", "HKD"] as const;

export function BidPricePage() {
  const { accountId } = useAccount();
  const [settings, setSettings] = useState<PricingSettings>({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  const [rules, setRules] = useState<PriceRule[]>([]);
  const [currencyRules, setCurrencyRules] = useState<CurrencyPriceRule[]>([]);
  const [tiers, setTiers] = useState<BudgetTier[]>([]);
  const [tierType, setTierType] = useState<"fixed" | "hourly">("fixed");
  const [tierCurrency, setTierCurrency] = useState<string>("USD");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, r, cr, bt] = await Promise.all([
      api<PricingSettings>(`/accounts/${accountId}/pricing`),
      api<PriceRule[]>(`/accounts/${accountId}/pricing/price-rules`),
      api<CurrencyPriceRule[]>(`/accounts/${accountId}/pricing/currency-price-rules`),
      api<BudgetTier[]>(`/accounts/${accountId}/pricing/budget-tiers`),
    ]);
    setSettings(s.data);
    setRules(r.data);
    setCurrencyRules(cr.data);
    setTiers(bt.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const visibleTiers = useMemo(
    () => tiers.filter((t) => t.projectType === tierType && Boolean(t.ranges[tierCurrency])),
    [tiers, tierType, tierCurrency],
  );

  const quickFill = (mode: "lowest" | "average" | "highest") => {
    const pickPrice = (min: number, max: number) => {
      const raw = mode === "lowest" ? min : mode === "highest" ? max : (min + max) / 2;
      return Math.max(1, Math.round(raw * 100) / 100);
    };
    if (tierCurrency === "USD") {
      const next = [...rules];
      for (const t of visibleTiers) {
        const range = t.ranges["USD"];
        if (!range) continue;
        const priceUsd = pickPrice(range.min, range.max);
        const idx = next.findIndex((r) => r.projectType === tierType && r.budgetMinUsd === range.min && r.budgetMaxUsd === range.max);
        if (idx >= 0) next[idx] = { ...next[idx]!, priceUsd };
        else next.push({ projectType: tierType, budgetMinUsd: range.min, budgetMaxUsd: range.max, priceUsd });
      }
      setRules(next);
      toaster.create({ title: `Filled ${tierType} USD rules (${mode}). Click Save price rules to persist.`, type: "info" });
    } else {
      const next = [...currencyRules];
      for (const t of visibleTiers) {
        const range = t.ranges[tierCurrency];
        if (!range) continue;
        const price = pickPrice(range.min, range.max);
        const idx = next.findIndex(
          (r) => r.projectType === tierType && r.currencyCode === tierCurrency && r.budgetMin === range.min && r.budgetMax === range.max,
        );
        if (idx >= 0) next[idx] = { ...next[idx]!, price };
        else next.push({ projectType: tierType, currencyCode: tierCurrency, budgetMin: range.min, budgetMax: range.max, price });
      }
      setCurrencyRules(next);
      toaster.create({ title: `Filled ${tierType} ${tierCurrency} rules (${mode}). Click Save currency rules to persist.`, type: "info" });
    }
  };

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

  const saveCurrencyRules = async () => {
    if (accountId == null) return;
    for (const r of currencyRules) {
      if (!/^[A-Z]{3}$/.test(r.currencyCode.trim().toUpperCase())) {
        toaster.create({ title: "Currency code must be 3 letters (e.g. EUR)", type: "warning" });
        return;
      }
      if (r.budgetMin > r.budgetMax || r.price <= 0) {
        toaster.create({ title: "Check currency rule min ≤ max and price > 0", type: "warning" });
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing/currency-price-rules`, {
        method: "PUT",
        json: { rules: currencyRules.map((r) => ({ ...r, currencyCode: r.currencyCode.trim().toUpperCase() })) },
      });
      toaster.create({ title: "Currency price rules saved", type: "success" });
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
      <PageHeader title="Bid Price" description="Formula percentages, USD tier prices, and project-currency fixed rules." />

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

      {tiers.length > 0 && (
        <Surface mb={4}>
          <HStack justify="space-between" flexWrap="wrap" gap={2} mb={3}>
            <div>
              <Text fontWeight="600">Quick-fill from Freelancer budget tiers</Text>
              <Text fontSize="xs" color="fg.muted">
                Prefills matching rules below for the chosen project type and currency, then click Save.
              </Text>
            </div>
            <HStack gap={2} flexWrap="wrap">
              <Button size="xs" variant={tierType === "fixed" ? "solid" : "outline"} colorPalette="teal" onClick={() => setTierType("fixed")}>
                Fixed
              </Button>
              <Button size="xs" variant={tierType === "hourly" ? "solid" : "outline"} colorPalette="teal" onClick={() => setTierType("hourly")}>
                Hourly
              </Button>
              <select
                aria-label="Tier currency"
                className="rounded-md border px-2 py-1 text-sm"
                value={tierCurrency}
                onChange={(e) => setTierCurrency(e.target.value)}
              >
                {TIER_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </HStack>
          </HStack>
          <HStack gap={2} mb={3} flexWrap="wrap">
            <Button size="xs" variant="outline" onClick={() => quickFill("lowest")}>
              Lowest
            </Button>
            <Button size="xs" variant="outline" onClick={() => quickFill("average")}>
              Average
            </Button>
            <Button size="xs" variant="outline" onClick={() => quickFill("highest")}>
              Highest
            </Button>
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            {visibleTiers
              .map((t) => {
                const r = t.ranges[tierCurrency];
                return r ? `${t.label}: ${r.min}–${r.max} ${tierCurrency}` : "";
              })
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </Surface>
      )}

      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          Budget tiers (USD)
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
        <HStack gap={2} mt={2}>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRules((prev) => [...prev, { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 100, priceUsd: 50 }])}
          >
            Add rule
          </Button>
          <Button colorPalette="teal" loading={busy} onClick={() => void saveRules()}>
            Save price rules
          </Button>
        </HStack>
      </Surface>

      <Surface>
        <Text fontWeight="600" mb={1}>
          Currency-specific price rules
        </Text>
        <Text fontSize="xs" color="fg.muted" mb={3}>
          Fixed prices in a project&apos;s own currency (takes priority over USD rules and formula).
        </Text>
        {currencyRules.map((r, i) => (
          <Stack key={i} direction="row" gap={2} mb={2} flexWrap="wrap" align="center">
            <select
              className="rounded-md border px-2 py-1 text-sm"
              value={r.projectType}
              onChange={(e) =>
                setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, projectType: e.target.value as "fixed" | "hourly" } : x)))
              }
            >
              <option value="fixed">fixed</option>
              <option value="hourly">hourly</option>
            </select>
            <Input
              w="80px"
              aria-label={`Currency rule ${i + 1} code`}
              value={r.currencyCode}
              onChange={(e) => setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, currencyCode: e.target.value.toUpperCase() } : x)))}
            />
            <Input
              w="100px"
              type="number"
              aria-label={`Currency rule ${i + 1} min`}
              value={r.budgetMin}
              onChange={(e) => setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMin: Number(e.target.value) } : x)))}
            />
            <Text>–</Text>
            <Input
              w="100px"
              type="number"
              aria-label={`Currency rule ${i + 1} max`}
              value={r.budgetMax}
              onChange={(e) => setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMax: Number(e.target.value) } : x)))}
            />
            <Text>→</Text>
            <Input
              w="100px"
              type="number"
              aria-label={`Currency rule ${i + 1} price`}
              value={r.price}
              onChange={(e) => setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, price: Number(e.target.value) } : x)))}
            />
            <Button size="xs" variant="outline" colorPalette="red" onClick={() => setCurrencyRules((prev) => prev.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Stack>
        ))}
        <HStack gap={2} mt={2}>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setCurrencyRules((prev) => [
                ...prev,
                { projectType: "fixed", currencyCode: tierCurrency === "USD" ? "EUR" : tierCurrency, budgetMin: 250, budgetMax: 750, price: 450 },
              ])
            }
          >
            Add currency rule
          </Button>
          <Button colorPalette="teal" variant="outline" loading={busy} onClick={() => void saveCurrencyRules()}>
            Save currency rules
          </Button>
        </HStack>
      </Surface>
    </>
  );
}
