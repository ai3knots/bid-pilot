import { Stack, Text } from "@chakra-ui/react";
import { useAccount } from "@/account/AccountContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { FixedPricesCard } from "@/components/pricing/FixedPricesCard";
import { FormulaCard } from "@/components/pricing/FormulaCard";
import { PrecedenceStrip } from "@/components/pricing/PrecedenceStrip";
import { ScopedPriceRulesCard } from "@/components/pricing/ScopedPriceRulesCard";

/**
 * Bid Price: how BidPilot works out what to bid. The strip at the top gives the order (skill price, category price, fixed price for all
 * projects, default formula); each card below is one of those steps, in the same order, and saves its own changes.
 */
export function BidPricePage() {
  const { accountId } = useAccount();
  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4} data-testid="bid-price-page">
      <PageHeader title="Bid Price" />
      <PrecedenceStrip />
      <ScopedPriceRulesCard />
      <FixedPricesCard />
      <FormulaCard />
    </Stack>
  );
}
