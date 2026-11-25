import { Box, Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, apiBlob, ApiError } from "@/api/client";
import type { BidRow } from "@/api/types";
import { toaster } from "@/components/ui/toaster";

export function BidsPage() {
  const { accountId } = useAccount();
  const [rows, setRows] = useState<BidRow[]>([]);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<{ id: number; text: string } | null>(null);
  const [stats, setStats] = useState<{ totals: { count: number; ai: number; basic: number; external: number } } | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [list, st] = await Promise.all([
      api<BidRow[]>(`/accounts/${accountId}/bids?limit=50`),
      api<{ totals: { count: number; ai: number; basic: number; external: number } }>(`/accounts/${accountId}/bids/stats`),
    ]);
    setRows(list.data);
    setTotal(Number(list.meta.total ?? list.data.length));
    setStats(st.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const openDetail = async (id: number) => {
    if (accountId == null) return;
    const { data } = await api<{ text: string }>(`/accounts/${accountId}/bids/${id}`);
    setDetail({ id, text: data.text });
  };

  const exportSheet = async () => {
    if (accountId == null) return;
    const to = new Date().toISOString().slice(0, 10);
    const fromDate = new Date();
    fromDate.setUTCDate(fromDate.getUTCDate() - 6);
    const from = fromDate.toISOString().slice(0, 10);
    try {
      const blob = await apiBlob(`/accounts/${accountId}/bids/export?from=${from}&to=${to}&tz=UTC`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bids-${from}-${to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Export failed", type: "error" });
    }
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <HStack justify="space-between">
        <Heading size="md">Bid history</Heading>
        <Button size="sm" variant="outline" onClick={() => void exportSheet()}>
          Export xlsx
        </Button>
      </HStack>
      {stats && (
        <Text fontSize="sm" color="fg.muted">
          Last 7 days: {stats.totals.count} bids (AI {stats.totals.ai}, template {stats.totals.basic}, custom {stats.totals.external})
        </Text>
      )}
      <Text fontSize="sm">Showing {rows.length} of {total}</Text>
      {rows.map((b) => (
        <Box key={b.id} bg="white" borderWidth="1px" rounded="md" p={3}>
          <HStack justify="space-between">
            <Box>
              <Text fontWeight="medium">{b.title}</Text>
              <Text fontSize="sm" color="fg.muted">
                {b.label} · {b.status} · {b.amount} {b.currency} · {b.kind}
              </Text>
            </Box>
            <Button size="xs" variant="ghost" onClick={() => void openDetail(b.id)}>
              Detail
            </Button>
          </HStack>
          {detail?.id === b.id && (
            <Text mt={2} whiteSpace="pre-wrap" fontSize="sm" bg="gray.50" p={2} rounded="md">
              {detail.text}
            </Text>
          )}
        </Box>
      ))}
    </Stack>
  );
}
