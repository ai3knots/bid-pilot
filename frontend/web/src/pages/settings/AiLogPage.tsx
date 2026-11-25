import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Stat,
  Text,
  Wrap,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuBot, LuRefreshCw } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const from = `${month}-01`;
  const last = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  const to = `${month}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

export function AiLogPage() {
  const { accountId } = useAccount();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<{
    totals: { count: number; ai: number; basic: number; external: number };
    tokens?: { prompt?: number; completion?: number; total?: number } | null;
    byModel?: Record<string, number> | null;
  } | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { from, to } = monthBounds(month);
    setLoading(true);
    try {
      const { data } = await api<{
        totals: { count: number; ai: number; basic: number; external: number };
        tokens?: { prompt?: number; completion?: number; total?: number } | null;
        byModel?: Record<string, number> | null;
      }>(`/accounts/${accountId}/bids/stats?from=${from}&to=${to}&tz=UTC`);
      setStats(data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, month]);

  useEffect(() => {
    void load();
  }, [load]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const models = stats?.byModel ? Object.entries(stats.byModel) : [];

  return (
    <Stack gap={4}>
      <PageHeader
        title="AI Bids Log"
        description="AI vs template bid volume for the selected month (from bid stats)."
        actions={
          <HStack gap={2} align="flex-end" flexWrap="wrap">
            <Field label="Month" w="auto">
              <Input
                aria-label="AI log month"
                type="month"
                size="sm"
                w="auto"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Button size="sm" variant="outline" loading={loading} onClick={() => void load()}>
              <LuRefreshCw size={14} />
              Refresh
            </Button>
          </HStack>
        }
      />

      {loading && !stats ? (
        <CardSkeleton count={1} />
      ) : stats ? (
        <Stack gap={4}>
          <SimpleGrid columns={{ base: 2, md: 4 }} gap={3}>
            <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <Stat.Root>
                  <Stat.Label fontSize="xs" color="fg.muted">
                    Total bids
                  </Stat.Label>
                  <Stat.ValueText fontSize="2xl" fontWeight="bold" className="tabular-nums">
                    {stats.totals.count}
                  </Stat.ValueText>
                </Stat.Root>
              </Card.Body>
            </Card.Root>
            <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <Stat.Root>
                  <Stat.Label fontSize="xs" color="fg.muted">
                    AI bids
                  </Stat.Label>
                  <Stat.ValueText fontSize="2xl" fontWeight="bold" color="brand.fg" className="tabular-nums">
                    {stats.totals.ai}
                  </Stat.ValueText>
                </Stat.Root>
              </Card.Body>
            </Card.Root>
            <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <Stat.Root>
                  <Stat.Label fontSize="xs" color="fg.muted">
                    Template bids
                  </Stat.Label>
                  <Stat.ValueText fontSize="2xl" fontWeight="bold" className="tabular-nums">
                    {stats.totals.basic}
                  </Stat.ValueText>
                </Stat.Root>
              </Card.Body>
            </Card.Root>
            <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <Stat.Root>
                  <Stat.Label fontSize="xs" color="fg.muted">
                    Custom / external
                  </Stat.Label>
                  <Stat.ValueText fontSize="2xl" fontWeight="bold" className="tabular-nums">
                    {stats.totals.external}
                  </Stat.ValueText>
                </Stat.Root>
              </Card.Body>
            </Card.Root>
          </SimpleGrid>

          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={5}>
              <Stack gap={3}>
                {models.length > 0 ? (
                  <Stack gap={2}>
                    <Text fontSize="sm" fontWeight="semibold">
                      By model
                    </Text>
                    <Wrap gap={2}>
                      {models.map(([name, count]) => (
                        <Badge key={name} size="sm" variant="subtle" colorPalette="brand" className="tabular-nums">
                          {name}: {count}
                        </Badge>
                      ))}
                    </Wrap>
                  </Stack>
                ) : null}

                {stats.tokens ? (
                  <Text fontSize="sm" color="fg.muted" className="tabular-nums">
                    Tokens — prompt {stats.tokens.prompt ?? "—"}, completion {stats.tokens.completion ?? "—"}, total{" "}
                    {stats.tokens.total ?? "—"}
                  </Text>
                ) : null}

                {stats.totals.count === 0 ? (
                  <EmptyState.Root py={4}>
                    <EmptyState.Content>
                      <EmptyState.Indicator>
                        <LuBot />
                      </EmptyState.Indicator>
                      <EmptyState.Title fontSize="md">No bids recorded for this month</EmptyState.Title>
                      <EmptyState.Description fontSize="sm">
                        Select another month or place AI-assisted bids from Search Projects.
                      </EmptyState.Description>
                    </EmptyState.Content>
                  </EmptyState.Root>
                ) : null}
              </Stack>
            </Card.Body>
          </Card.Root>
        </Stack>
      ) : null}
    </Stack>
  );
}
