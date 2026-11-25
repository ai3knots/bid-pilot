import {
  Badge,
  Button,
  ButtonGroup,
  Card,
  EmptyState,
  HStack,
  IconButton,
  SegmentGroup,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuDollarSign, LuPlus, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { BudgetTier, CurrencyPriceRule, PriceRule, PricingSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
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

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Bid Price"
        description="Formula percentages, USD tier prices, and project-currency fixed rules."
      />

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Card.Title fontSize="sm" fontWeight="semibold">
            Formula percentages
          </Card.Title>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={4}>
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4} maxW="460px">
              <Field label="Lower %">
                <UnitNumberInput
                  min={1}
                  max={500}
                  unit="%"
                  value={settings.lowerPct}
                  onValueChange={(v) => setSettings({ ...settings, lowerPct: v ?? 100 })}
                />
              </Field>
              <Field label="Higher %">
                <UnitNumberInput
                  min={1}
                  max={500}
                  unit="%"
                  value={settings.higherPct}
                  onValueChange={(v) => setSettings({ ...settings, higherPct: v ?? 100 })}
                />
              </Field>
            </SimpleGrid>
            <Text fontSize="xs" color="fg.muted">
              Default period days is edited on Project Period (kept in sync with the same pricing settings object).
            </Text>
            <SaveBar loading={busy} onSave={() => void saveSettings()} />
          </Stack>
        </Card.Body>
      </Card.Root>

      {tiers.length > 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack justify="space-between" flexWrap="wrap" gap={3} w="full">
              <Stack gap={0.5}>
                <Card.Title fontSize="sm" fontWeight="semibold">
                  Quick-fill from Freelancer budget tiers
                </Card.Title>
                <Text fontSize="xs" color="fg.muted">
                  Prefills matching rules below for the chosen project type and currency, then click Save.
                </Text>
              </Stack>
              <HStack gap={2} flexWrap="wrap" align="center">
                <SegmentGroup.Root
                  size="sm"
                  value={tierType}
                  onValueChange={(d) => {
                    if (d.value === "fixed" || d.value === "hourly") setTierType(d.value);
                  }}
                >
                  <SegmentGroup.Indicator />
                  <SegmentGroup.Item value="fixed">
                    <SegmentGroup.ItemText>Fixed</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                  <SegmentGroup.Item value="hourly">
                    <SegmentGroup.ItemText>Hourly</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                </SegmentGroup.Root>
                <AppNativeSelect
                  aria-label="Tier currency"
                  size="sm"
                  w="104px"
                  value={tierCurrency}
                  onChange={(e) => setTierCurrency(e.target.value)}
                >
                  {TIER_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </AppNativeSelect>
              </HStack>
            </HStack>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={3}>
              <HStack gap={2.5} flexWrap="wrap" align="center">
                <Text fontSize="xs" fontWeight="medium" color="fg.muted">
                  Fill preset:
                </Text>
                <ButtonGroup size="sm" variant="outline">
                  <Button onClick={() => quickFill("lowest")}>Lowest</Button>
                  <Button onClick={() => quickFill("average")}>Average</Button>
                  <Button onClick={() => quickFill("highest")}>Highest</Button>
                </ButtonGroup>
              </HStack>
              <HStack gap={1.5} flexWrap="wrap">
                {visibleTiers.map((t) => {
                  const r = t.ranges[tierCurrency];
                  if (!r) return null;
                  return (
                    <Badge key={t.label} size="sm" variant="subtle" className="tabular-nums">
                      {t.label}: {r.min}–{r.max} {tierCurrency}
                    </Badge>
                  );
                })}
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      ) : null}

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <HStack justify="space-between" flexWrap="wrap" gap={2} w="full">
            <Card.Title fontSize="sm" fontWeight="semibold">
              Budget tiers (USD)
            </Card.Title>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setRules((prev) => [...prev, { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 100, priceUsd: 50 }])}
            >
              <LuPlus size={13} />
              Add rule
            </Button>
          </HStack>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={3}>
            {rules.length === 0 ? (
              <EmptyState.Root py={3}>
                <EmptyState.Content>
                  <EmptyState.Indicator>
                    <LuDollarSign />
                  </EmptyState.Indicator>
                  <EmptyState.Title fontSize="sm">No USD budget rules</EmptyState.Title>
                  <EmptyState.Description fontSize="xs">
                    Use Quick-fill above or click Add rule to define USD bid tiers.
                  </EmptyState.Description>
                </EmptyState.Content>
              </EmptyState.Root>
            ) : (
              <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
                <Table.Root size="sm">
                  <Table.Header bg="bg.subtle">
                    <Table.Row>
                      <Table.ColumnHeader w="120px">Type</Table.ColumnHeader>
                      <Table.ColumnHeader>Min Budget</Table.ColumnHeader>
                      <Table.ColumnHeader>Max Budget</Table.ColumnHeader>
                      <Table.ColumnHeader>Bid Price</Table.ColumnHeader>
                      <Table.ColumnHeader w="56px" />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rules.map((r, i) => (
                      <Table.Row key={i}>
                        <Table.Cell>
                          <AppNativeSelect
                            aria-label={`Rule ${i + 1} type`}
                            value={r.projectType}
                            onChange={(e) =>
                              setRules((prev) =>
                                prev.map((x, j) => (j === i ? { ...x, projectType: e.target.value as "fixed" | "hourly" } : x)),
                              )
                            }
                          >
                            <option value="fixed">fixed</option>
                            <option value="hourly">hourly</option>
                          </AppNativeSelect>
                        </Table.Cell>
                        <Table.Cell>
                          <UnitNumberInput
                            min={0}
                            prefix="$"
                            aria-label={`Rule ${i + 1} min`}
                            value={r.budgetMinUsd}
                            onValueChange={(v) =>
                              setRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMinUsd: v ?? 0 } : x)))
                            }
                          />
                        </Table.Cell>
                        <Table.Cell>
                          <UnitNumberInput
                            min={0}
                            prefix="$"
                            aria-label={`Rule ${i + 1} max`}
                            value={r.budgetMaxUsd}
                            onValueChange={(v) =>
                              setRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMaxUsd: v ?? 0 } : x)))
                            }
                          />
                        </Table.Cell>
                        <Table.Cell>
                          <UnitNumberInput
                            min={1}
                            prefix="$"
                            aria-label={`Rule ${i + 1} price`}
                            value={r.priceUsd}
                            onValueChange={(v) =>
                              setRules((prev) => prev.map((x, j) => (j === i ? { ...x, priceUsd: v ?? 1 } : x)))
                            }
                          />
                        </Table.Cell>
                        <Table.Cell textAlign="right">
                          <IconButton
                            size="xs"
                            variant="ghost"
                            colorPalette="red"
                            aria-label={`Remove rule ${i + 1}`}
                            onClick={() => setRules((prev) => prev.filter((_, j) => j !== i))}
                          >
                            <LuTrash2 size={14} />
                          </IconButton>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              </Table.ScrollArea>
            )}
          </Stack>
        </Card.Body>
        <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void saveRules()}>
            Save price rules
          </Button>
        </Card.Footer>
      </Card.Root>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <HStack justify="space-between" flexWrap="wrap" gap={2} w="full">
            <Stack gap={0.5}>
              <Card.Title fontSize="sm" fontWeight="semibold">
                Currency-specific price rules
              </Card.Title>
              <Text fontSize="xs" color="fg.muted">
                Fixed prices in a project&apos;s own currency (takes priority over USD rules and formula).
              </Text>
            </Stack>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                setCurrencyRules((prev) => [
                  ...prev,
                  { projectType: "fixed", currencyCode: tierCurrency === "USD" ? "EUR" : tierCurrency, budgetMin: 250, budgetMax: 750, price: 450 },
                ])
              }
            >
              <LuPlus size={13} />
              Add currency rule
            </Button>
          </HStack>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={3}>
            {currencyRules.length === 0 ? (
              <EmptyState.Root py={3}>
                <EmptyState.Content>
                  <EmptyState.Indicator>
                    <LuDollarSign />
                  </EmptyState.Indicator>
                  <EmptyState.Title fontSize="sm">No currency-specific rules</EmptyState.Title>
                  <EmptyState.Description fontSize="xs">
                    Add a currency rule to override USD conversions for EUR, GBP, AUD, or other currencies.
                  </EmptyState.Description>
                </EmptyState.Content>
              </EmptyState.Root>
            ) : (
              <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
                <Table.Root size="sm">
                  <Table.Header bg="bg.subtle">
                    <Table.Row>
                      <Table.ColumnHeader w="115px">Type</Table.ColumnHeader>
                      <Table.ColumnHeader w="110px">Currency</Table.ColumnHeader>
                      <Table.ColumnHeader>Min Budget</Table.ColumnHeader>
                      <Table.ColumnHeader>Max Budget</Table.ColumnHeader>
                      <Table.ColumnHeader>Bid Price</Table.ColumnHeader>
                      <Table.ColumnHeader w="56px" />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {currencyRules.map((r, i) => {
                      const currencyOptions = TIER_CURRENCIES.includes(r.currencyCode as (typeof TIER_CURRENCIES)[number])
                        ? [...TIER_CURRENCIES]
                        : [r.currencyCode, ...TIER_CURRENCIES];
                      return (
                        <Table.Row key={i}>
                          <Table.Cell>
                            <AppNativeSelect
                              aria-label={`Currency rule ${i + 1} type`}
                              value={r.projectType}
                              onChange={(e) =>
                                setCurrencyRules((prev) =>
                                  prev.map((x, j) => (j === i ? { ...x, projectType: e.target.value as "fixed" | "hourly" } : x)),
                                )
                              }
                            >
                              <option value="fixed">fixed</option>
                              <option value="hourly">hourly</option>
                            </AppNativeSelect>
                          </Table.Cell>
                          <Table.Cell>
                            <AppNativeSelect
                              aria-label={`Currency rule ${i + 1} code`}
                              value={r.currencyCode}
                              onChange={(e) =>
                                setCurrencyRules((prev) =>
                                  prev.map((x, j) => (j === i ? { ...x, currencyCode: e.target.value.toUpperCase() } : x)),
                                )
                              }
                            >
                              {currencyOptions.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </AppNativeSelect>
                          </Table.Cell>
                          <Table.Cell>
                            <UnitNumberInput
                              min={0}
                              aria-label={`Currency rule ${i + 1} min`}
                              value={r.budgetMin}
                              onValueChange={(v) =>
                                setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMin: v ?? 0 } : x)))
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <UnitNumberInput
                              min={0}
                              aria-label={`Currency rule ${i + 1} max`}
                              value={r.budgetMax}
                              onValueChange={(v) =>
                                setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, budgetMax: v ?? 0 } : x)))
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <UnitNumberInput
                              min={1}
                              unit={r.currencyCode}
                              aria-label={`Currency rule ${i + 1} price`}
                              value={r.price}
                              onValueChange={(v) =>
                                setCurrencyRules((prev) => prev.map((x, j) => (j === i ? { ...x, price: v ?? 1 } : x)))
                              }
                            />
                          </Table.Cell>
                          <Table.Cell textAlign="right">
                            <IconButton
                              size="xs"
                              variant="ghost"
                              colorPalette="red"
                              aria-label={`Remove currency rule ${i + 1}`}
                              onClick={() => setCurrencyRules((prev) => prev.filter((_, j) => j !== i))}
                            >
                              <LuTrash2 size={14} />
                            </IconButton>
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table.Root>
              </Table.ScrollArea>
            )}
          </Stack>
        </Card.Body>
        <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Button size="sm" variant="outline" colorPalette="brand" loading={busy} onClick={() => void saveCurrencyRules()}>
            Save currency rules
          </Button>
        </Card.Footer>
      </Card.Root>
    </Stack>
  );
}
