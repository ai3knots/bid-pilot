import { Box, Card, SimpleGrid, Skeleton, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { PricingSettings } from "@/api/types";
import { Field } from "@/components/ui/field";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { toaster } from "@/components/ui/toaster";
import { money } from "./format";

/** The example project the live preview prices. */
const EXAMPLE = { min: 100, max: 500 } as const;

/** What the formula bids on the example project: the budget midpoint, times the lower and higher percentage. */
function exampleBid(lowerPct: number, higherPct: number): { low: number; high: number } {
  const base = (EXAMPLE.min + EXAMPLE.max) / 2;
  return { low: Math.round(base * lowerPct) / 100, high: Math.round(base * higherPct) / 100 };
}

/** The default formula: used when no fixed price, skill rule or category rule applies. */
export function FormulaCard() {
  const { accountId } = useAccount();
  const [saved, setSaved] = useState<PricingSettings | null>(null);
  const [lowerPct, setLowerPct] = useState(100);
  const [higherPct, setHigherPct] = useState(100);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const res = await api<PricingSettings>(`/accounts/${accountId}/pricing`);
    setSaved(res.data);
    setLowerPct(res.data.lowerPct);
    setHigherPct(res.data.higherPct);
  }, [accountId]);

  useEffect(() => {
    setSaved(null);
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the pricing settings", type: "error" }));
  }, [load]);

  const invalid = lowerPct > higherPct;
  const dirty = saved !== null && (lowerPct !== saved.lowerPct || higherPct !== saved.higherPct);
  const { low, high } = exampleBid(lowerPct, higherPct);

  const save = async () => {
    if (accountId == null || saved === null || invalid) return;
    setBusy(true);
    try {
      // The default delivery period lives on the Project Period page; it is sent back unchanged.
      const res = await api<PricingSettings>(`/accounts/${accountId}/pricing`, { method: "PUT", json: { lowerPct, higherPct, defaultPeriodDays: saved.defaultPeriodDays } });
      setSaved(res.data);
      toaster.create({ title: "Default formula saved", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs" data-testid="formula-card">
      <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
        <Card.Title fontSize="sm" fontWeight="semibold">
          Default formula
        </Card.Title>
      </Card.Header>
      <Card.Body p={5}>
        {saved === null ? (
          <Skeleton h="96px" maxW="520px" />
        ) : (
          <Stack gap={5}>
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4} maxW="460px">
              <Field label="Lower %" invalid={invalid}>
                <UnitNumberInput min={1} max={1000} unit="%" aria-label="Lower percentage" value={lowerPct} onValueChange={(v) => setLowerPct(v ?? 100)} />
              </Field>
              <Field label="Higher %" invalid={invalid} errorText="Must be at least the lower %">
                <UnitNumberInput min={1} max={1000} unit="%" aria-label="Higher percentage" value={higherPct} onValueChange={(v) => setHigherPct(v ?? 100)} />
              </Field>
            </SimpleGrid>

            <Box borderWidth="1px" borderColor="border.muted" bg="bg.subtle" rounded="md" px={4} py={3} maxW="460px" aria-live="polite" data-testid="formula-example">
              <Text fontSize="xs" color="fg.muted">
                On a {money(EXAMPLE.min, "USD")}–{money(EXAMPLE.max, "USD")} project, BidPilot bids
              </Text>
              <Text fontSize="lg" fontWeight="semibold" color="fg" className="tabular-nums">
                {invalid ? "—" : low === high ? money(low, "USD") : `${money(low, "USD")} – ${money(high, "USD")}`}
              </Text>
              <Text fontSize="xs" color="fg.muted">
                {low === high && !invalid ? "The exact midpoint, adjusted by your percentage." : "A random amount in this range each time, so bids are not identical."}
              </Text>
            </Box>
          </Stack>
        )}
        {saved === null ? null : <SaveBar dirty={dirty && !invalid} loading={busy} onSave={() => void save()} onReset={() => { setLowerPct(saved.lowerPct); setHigherPct(saved.higherPct); }} />}
      </Card.Body>
    </Card.Root>
  );
}
