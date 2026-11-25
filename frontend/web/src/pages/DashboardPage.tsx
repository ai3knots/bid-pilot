import { Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, API_BASE, ApiError } from "@/api/client";
import type { BidRow } from "@/api/types";
import { MyBidsTable } from "@/components/bids/MyBidsTable";
import { PageHeader } from "@/components/layout/PageHeader";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function DashboardPage() {
  const { accountId, setup, account } = useAccount();
  const [from, setFrom] = useState(isoDaysAgo(6));
  const [to, setTo] = useState(isoDaysAgo(0));
  const [rows, setRows] = useState<BidRow[]>([]);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<{ id: number; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<{ totals: { count: number; ai: number; basic: number; external: number } } | null>(null);
  const [allowance, setAllowance] = useState<{ used: number; limit: number | null; remaining: number | null } | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const range = `from=${from}&to=${to}&tz=UTC`;
      const [list, st, all] = await Promise.all([
        api<BidRow[]>(`/accounts/${accountId}/bids?limit=50&${range}`),
        api<{ totals: { count: number; ai: number; basic: number; external: number } }>(`/accounts/${accountId}/bids/stats?${range}`),
        api<{ used: number; limit: number | null; remaining: number | null }>(`/accounts/${accountId}/bids/allowance`).catch(() => ({
          data: null,
        })),
      ]);
      setRows(list.data);
      setTotal(Number(list.meta.total ?? list.data.length));
      setStats(st.data);
      setAllowance(all.data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed to load bids", type: "error" });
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

  if (accountId == null) {
    return (
      <Surface>
        <Text mb={3}>Connect a Freelancer account to see your bids.</Text>
        <Button asChild colorPalette="teal">
          <Link to="/settings/account">Connect account</Link>
        </Button>
      </Surface>
    );
  }

  return (
    <>
      <PageHeader
        title="My Bids"
        description="Bids placed for the selected date range."
        actions={
          <HStack flexWrap="wrap" gap={2}>
            <label className="text-sm font-medium">
              From
              <Input aria-label="My bids from date" type="date" ml={2} w="auto" size="sm" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="text-sm font-medium">
              To
              <Input aria-label="My bids to date" type="date" ml={2} w="auto" size="sm" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <Button size="sm" colorPalette="teal" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/bids">Bid History</Link>
            </Button>
          </HStack>
        }
      />

      <HStack gap={4} mb={4} flexWrap="wrap">
        {stats && (
          <Surface py={3} px={4}>
            <Text fontSize="xs" color="fg.muted">
              In range
            </Text>
            <Text fontWeight="700">
              {stats.totals.count} bids · AI {stats.totals.ai}
            </Text>
          </Surface>
        )}
        {allowance && (
          <Surface py={3} px={4}>
            <Text fontSize="xs" color="fg.muted">
              Monthly allowance
            </Text>
            <Text fontWeight="700">
              {allowance.used}
              {allowance.limit != null ? ` / ${allowance.limit}` : ""} used
              {allowance.remaining != null ? ` · ${allowance.remaining} left` : ""}
            </Text>
          </Surface>
        )}
        {account && (
          <Surface py={3} px={4}>
            <Text fontSize="xs" color="fg.muted">
              Account
            </Text>
            <Text fontWeight="700">
              {account.label} · {account.status} · {account.executionMode}
              {account.autobidEnabled ? " · autobid on" : ""}
            </Text>
          </Surface>
        )}
      </HStack>

      {setup && (
        <Surface borderColor={setup.ready ? "border" : "orange.400"} bg={setup.ready ? "bg.panel" : "orange.50"} mb={4}>
          <HStack justify="space-between" mb={2} flexWrap="wrap" gap={2}>
            <Text fontWeight="700">Getting Started Checklist</Text>
            <Text fontSize="xs" color="fg.muted">
              {setup.ready ? "Ready for assisted & automatic bidding" : `${setup.withoutTemplate.count} skills need templates · ${setup.withoutAiTemplate.count} need AI templates`}
            </Text>
          </HStack>
          <Stack gap={1.5} fontSize="sm" mb={3}>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>{account ? "✓" : "○"} 1. Connect Freelancer account & verify token</Text>
              <Link to="/settings/account">Account & Security</Link>
            </HStack>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>{setup.includedSkills > 0 ? "✓" : "○"} 2. Sync & select included/excluded skills ({setup.includedSkills} included)</Text>
              <Link to="/settings/skills">Skills</Link>
            </HStack>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>{setup.withoutTemplate.count === 0 && setup.includedSkills > 0 ? "✓" : "○"} 3. Create standard templates covering active skills</Text>
              <Link to="/settings/templates">Templates</Link>
            </HStack>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>{setup.withoutAiTemplate.count === 0 && setup.includedSkills > 0 ? "✓" : "○"} 4. Create AI templates for personalized bids</Text>
              <Link to="/settings/ai-templates">AI Templates</Link>
            </HStack>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>• 5. Review project filters, bid price & delivery period</Text>
              <HStack gap={3}>
                <Link to="/settings/client">Client Filters</Link>
                <Link to="/settings/bid-price">Bid Price</Link>
                <Link to="/settings/period">Project Period</Link>
              </HStack>
            </HStack>
            <HStack justify="space-between" flexWrap="wrap">
              <Text>{account?.autobidEnabled ? "✓" : "○"} 6. Enable autobidding or scheduled sessions</Text>
              <Link to="/settings/autobid">Autobidding</Link>
            </HStack>
          </Stack>
          <HStack justify="space-between" pt={2} borderTopWidth="1px" borderColor="border" flexWrap="wrap" gap={2}>
            <Text fontSize="xs" color="fg.muted">
              Help &amp; API Reference: explore endpoints or check live bid mode (`BIDS_LIVE`).
            </Text>
            <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer" className="text-xs font-semibold">
              Open API Docs (Swagger)
            </a>
          </HStack>
        </Surface>
      )}

      <Text fontSize="sm" color="fg.muted" mb={2}>
        Showing {rows.length} of {total}
      </Text>

      {rows.length === 0 && !loading ? (
        <Text color="fg.muted">No bids in this range yet. Head to Search Projects when you are ready.</Text>
      ) : (
        <MyBidsTable rows={rows} onViewBid={(id) => void openDetail(id)} detail={detail} />
      )}
    </>
  );
}
