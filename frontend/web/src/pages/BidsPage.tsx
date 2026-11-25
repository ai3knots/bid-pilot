import {
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Stat,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuDownload, LuInbox } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, apiBlob, ApiError } from "@/api/client";
import type { BidRow } from "@/api/types";
import { MyBidsTable } from "@/components/bids/MyBidsTable";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function BidsPage() {
  const { accountId } = useAccount();
  const [from, setFrom] = useState(isoDaysAgo(6));
  const [to, setTo] = useState(isoDaysAgo(0));
  const [rows, setRows] = useState<BidRow[]>([]);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<{ id: number; text: string } | null>(null);
  const [stats, setStats] = useState<{ totals: { count: number; ai: number; basic: number; external: number } } | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const range = `from=${from}&to=${to}&tz=UTC`;
      const [list, st] = await Promise.all([
        api<BidRow[]>(`/accounts/${accountId}/bids?limit=50&${range}`),
        api<{ totals: { count: number; ai: number; basic: number; external: number } }>(`/accounts/${accountId}/bids/stats?${range}`),
      ]);
      setRows(list.data);
      setTotal(Number(list.meta.total ?? list.data.length));
      setStats(st.data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: number) => {
    if (accountId == null) return;
    if (detail?.id === id) {
      setDetail(null);
      return;
    }
    try {
      const { data } = await api<{ text: string }>(`/accounts/${accountId}/bids/${id}`);
      setDetail({ id, text: data.text });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not load bid", type: "error" });
    }
  };

  const exportSheet = async () => {
    if (accountId == null) return;
    setExporting(true);
    try {
      const blob = await apiBlob(`/accounts/${accountId}/bids/export?from=${from}&to=${to}&tz=UTC`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bids-${from}-${to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toaster.create({ title: "Export downloaded", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Export failed", type: "error" });
    } finally {
      setExporting(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Bid History"
        description="All bids placed in the selected date range."
        actions={
          <Button size="sm" variant="outline" loading={exporting} onClick={() => void exportSheet()}>
            <LuDownload size={14} />
            Export xlsx
          </Button>
        }
      />

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Body p={4}>
          <HStack gap={3} flexWrap="wrap" align="flex-end">
            <Field label="From" w="auto">
              <Input
                aria-label="Bids from date"
                type="date"
                size="sm"
                w="auto"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Field label="To" w="auto">
              <Input
                aria-label="Bids to date"
                type="date"
                size="sm"
                w="auto"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Button size="sm" colorPalette="brand" loading={loading} onClick={() => void load()}>
              Apply
            </Button>
          </HStack>
        </Card.Body>
      </Card.Root>

      {stats ? (
        <SimpleGrid columns={{ base: 2, md: 4 }} gap={3} data-testid="bids-stats">
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={3.5}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Total bids
                </Stat.Label>
                <Stat.ValueText fontSize="lg" fontWeight="bold" className="tabular-nums">
                  {stats.totals.count}
                </Stat.ValueText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={3.5}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  AI bids
                </Stat.Label>
                <Stat.ValueText fontSize="lg" fontWeight="bold" className="tabular-nums">
                  {stats.totals.ai}
                </Stat.ValueText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={3.5}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Template bids
                </Stat.Label>
                <Stat.ValueText fontSize="lg" fontWeight="bold" className="tabular-nums">
                  {stats.totals.basic}
                </Stat.ValueText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={3.5}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Custom / External
                </Stat.Label>
                <Stat.ValueText fontSize="lg" fontWeight="bold" className="tabular-nums">
                  {stats.totals.external}
                </Stat.ValueText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
        </SimpleGrid>
      ) : null}

      <Text fontSize="xs" color="fg.muted" className="tabular-nums">
        Showing {rows.length} of {total}
      </Text>

      {loading && rows.length === 0 ? (
        <TableSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={4}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuInbox />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No bids in this range</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Expand the date range above and click Apply.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <MyBidsTable rows={rows} onViewBid={(id) => void openDetail(id)} detail={detail} />
      )}
    </Stack>
  );
}
