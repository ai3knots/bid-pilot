import { Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, apiBlob, ApiError } from "@/api/client";
import type { BidRow } from "@/api/types";
import { MyBidsTable } from "@/components/bids/MyBidsTable";
import { PageHeader } from "@/components/layout/PageHeader";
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

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Bid History"
        description="All bids placed in the selected date range."
        actions={
          <Button size="sm" variant="outline" loading={exporting} onClick={() => void exportSheet()}>
            Export xlsx
          </Button>
        }
      />
      <HStack gap={3} flexWrap="wrap">
        <label className="text-sm">
          From
          <Input aria-label="Bids from date" type="date" ml={2} w="auto" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm">
          To
          <Input aria-label="Bids to date" type="date" ml={2} w="auto" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <Button size="sm" colorPalette="teal" loading={loading} onClick={() => void load()}>
          Apply
        </Button>
      </HStack>
      {stats && (
        <Text fontSize="sm" color="fg.muted" data-testid="bids-stats">
          Range totals: {stats.totals.count} bids (AI {stats.totals.ai}, template {stats.totals.basic}, custom {stats.totals.external})
        </Text>
      )}
      <Text fontSize="sm">
        Showing {rows.length} of {total}
      </Text>
      {rows.length === 0 && !loading ? (
        <Text color="fg.muted">No bids in this range.</Text>
      ) : (
        <MyBidsTable rows={rows} onViewBid={(id) => void openDetail(id)} detail={detail} />
      )}
    </Stack>
  );
}
