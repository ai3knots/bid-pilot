import { Card, HStack, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { BudgetTier, CurrencyPriceRule, PriceRule } from "@/api/types";
import { toaster } from "@/components/ui/toaster";
import { FixedPriceEditor } from "./FixedPriceEditor";
import { type FixedRule, order, unique } from "./fixedPrices";
import { SaveStatus } from "./SaveStatus";
import { useSaveQueue } from "./useSaveQueue";

const fromUsd = (r: PriceRule): FixedRule => ({ projectType: r.projectType, currencyCode: "USD", min: r.budgetMinUsd, max: r.budgetMaxUsd, price: r.priceUsd });
const fromCurrency = (r: CurrencyPriceRule): FixedRule => ({ projectType: r.projectType, currencyCode: r.currencyCode, min: r.budgetMin, max: r.budgetMax, price: r.price });
const toUsd = (r: FixedRule): PriceRule => ({ projectType: r.projectType, budgetMinUsd: r.min, budgetMaxUsd: r.max, priceUsd: r.price });
const toCurrency = (r: FixedRule): CurrencyPriceRule => ({ projectType: r.projectType, currencyCode: r.currencyCode, budgetMin: r.min, budgetMax: r.max, price: r.price });
const usdOf = (list: readonly FixedRule[]) => list.filter((r) => r.currencyCode === "USD").map(toUsd);
const otherOf = (list: readonly FixedRule[]) => list.filter((r) => r.currencyCode !== "USD").map(toCurrency);
const normalize = (list: FixedRule[]) => unique(list).sort(order);

/**
 * Fixed prices for every project, by budget range: the third step of the price order. They apply when no skill price and no
 * category price does. USD rules and rules in other currencies are one grid here and are saved to the right list.
 */
export function FixedPricesCard() {
  const { accountId } = useAccount();
  const [tiers, setTiers] = useState<BudgetTier[]>([]);
  const [loaded, setLoaded] = useState(false);

  const fetchRules = useCallback(async (): Promise<FixedRule[]> => {
    const [usd, other] = await Promise.all([api<PriceRule[]>(`/accounts/${accountId}/pricing/price-rules`), api<CurrencyPriceRule[]>(`/accounts/${accountId}/pricing/currency-price-rules`)]);
    return normalize([...usd.data.map(fromUsd), ...other.data.map(fromCurrency)]);
  }, [accountId]);

  // The USD list and the other-currencies list are separate on the server; only the one that changed is sent.
  const queue = useSaveQueue<FixedRule>({
    normalize,
    reload: fetchRules,
    save: async (next, before) => {
      if (JSON.stringify(usdOf(next)) !== JSON.stringify(usdOf(before))) await api(`/accounts/${accountId}/pricing/price-rules`, { method: "PUT", json: { rules: usdOf(next) } });
      if (JSON.stringify(otherOf(next)) !== JSON.stringify(otherOf(before))) await api(`/accounts/${accountId}/pricing/currency-price-rules`, { method: "PUT", json: { rules: otherOf(next) } });
    },
  });
  const { reset } = queue;

  useEffect(() => {
    if (accountId == null) return;
    setLoaded(false);
    void Promise.all([fetchRules(), api<BudgetTier[]>(`/accounts/${accountId}/pricing/budget-tiers`)])
      .then(([list, bt]) => {
        reset(list);
        setTiers(bt.data);
        setLoaded(true);
      })
      .catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the fixed prices", type: "error" }));
  }, [accountId, fetchRules, reset]);

  if (accountId == null) return null;

  return (
    <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs" data-testid="fixed-prices">
      <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
        <HStack justify="space-between" align="flex-start" flexWrap="wrap" gap={2} w="full">
          <Stack gap={0.5}>
            <Card.Title fontSize="sm" fontWeight="semibold">
              Fixed prices for all projects
            </Card.Title>
            <Text fontSize="xs" color="fg.muted">
              Used when no skill, skill set or category price applies. Fill in only the ranges you want a set price for: when a project&apos;s whole budget falls inside one, that price is used and no percentage applies.
            </Text>
          </Stack>
          <SaveStatus status={queue.status} testId="fixed-prices-status" />
        </HStack>
      </Card.Header>
      <Card.Body p={5}>
        <FixedPriceEditor rules={queue.rules} tiers={tiers} loaded={loaded} commit={queue.commit} epoch={queue.epoch} />
      </Card.Body>
    </Card.Root>
  );
}
