import { Button, Card, EmptyState, HStack, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuDownload, LuInbox, LuRefreshCw } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, apiBlob, ApiError } from "@/api/client";
import type { BidRow, BidSummary } from "@/api/types";
import { BidDrawer } from "@/components/bids/BidDrawer";
import { BidFilters } from "@/components/bids/BidFilters";
import { initialFilters, rangeProblem, type BidFilterValue } from "@/components/bids/bidFilterState";
import { BidSummaryBar } from "@/components/bids/BidSummaryBar";
import { browserZone, MAX_EXPORT_DAYS, rangeDays } from "@/components/bids/bidMeta";
import { MyBidsTable } from "@/components/bids/MyBidsTable";
import { PageHeader } from "@/components/layout/PageHeader";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";
import { useLiveEvents } from "@/events/EventsContext";

const PAGE_SIZE = 30;

/** The query every call shares: the dates in the viewer's own zone, who made the bid, and the search. */
function baseQuery(f: BidFilterValue, zone: string): URLSearchParams {
  const qs = new URLSearchParams({ from: f.from, to: f.to, tz: zone });
  if (f.mode !== "all") qs.set("mode", f.mode);
  if (f.q) qs.set("q", f.q);
  return qs;
}

export function BidsPage() {
  const { accountId } = useAccount();
  const { subscribe } = useLiveEvents();
  const zone = useMemo(() => browserZone(), []);
  const [filters, setFilters] = useState<BidFilterValue>(() => initialFilters(zone));
  const [rows, setRows] = useState<BidRow[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState<BidSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [openBid, setOpenBid] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const latest = useRef(0);

  const problem = rangeProblem(filters.from, filters.to);
  const baseline = useMemo(() => initialFilters(zone), [zone]);
  const dirty = filters.from !== baseline.from || filters.to !== baseline.to || filters.status !== "all" || filters.mode !== "all" || filters.q !== "";
  const days = rangeDays(filters.from, filters.to);
  const exportTooLong = !Number.isNaN(days) && days > MAX_EXPORT_DAYS;

  const { from, to, status, mode, q } = filters;

  // The figures above the list follow everything but the result, which is what they count.
  useEffect(() => {
    if (accountId == null || problem) return;
    const mine = ++latest.current;
    void api<BidSummary>(`/accounts/${accountId}/bids/summary?${baseQuery({ from, to, mode, q, status: "all", preset: "custom" }, zone)}`)
      .then(({ data }) => {
        if (mine === latest.current) setSummary(data);
      })
      .catch((e: unknown) => {
        if (mine === latest.current) toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the summary", type: "error" });
      });
  }, [accountId, from, to, mode, q, zone, problem, tick]);

  // The list restarts from the newest bid whenever anything it depends on changes.
  const listRequest = useRef(0);
  useEffect(() => {
    if (accountId == null || problem) return;
    const mine = ++listRequest.current;
    setLoading(true);
    const qs = baseQuery({ from, to, mode, q, status, preset: "custom" }, zone);
    if (status !== "all") qs.set("status", status);
    qs.set("limit", String(PAGE_SIZE));
    api<BidRow[]>(`/accounts/${accountId}/bids?${qs}`)
      .then((res) => {
        if (mine !== listRequest.current) return;
        setRows(res.data);
        setTotal(Number(res.meta.total ?? res.data.length));
        setNextCursor((res.meta.nextCursor as string | null | undefined) ?? null);
      })
      .catch((e: unknown) => {
        if (mine === listRequest.current) toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the bids", type: "error" });
      })
      .finally(() => {
        if (mine === listRequest.current) setLoading(false);
      });
  }, [accountId, from, to, status, mode, q, zone, problem, tick]);

  // A bid made or settled while the page is open appears without a reload.
  useEffect(() => subscribe((event) => event.type === "bid.result" && setTick((t) => t + 1)), [subscribe]);

  const loadMore = useCallback(async () => {
    if (accountId == null || !nextCursor) return;
    const mine = listRequest.current;
    setLoadingMore(true);
    try {
      const qs = baseQuery(filters, zone);
      if (filters.status !== "all") qs.set("status", filters.status);
      qs.set("limit", String(PAGE_SIZE));
      qs.set("cursor", nextCursor);
      const res = await api<BidRow[]>(`/accounts/${accountId}/bids?${qs}`);
      if (mine !== listRequest.current) return; // the filters changed while this page was coming
      setRows((current) => {
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...res.data.filter((r) => !seen.has(r.id))];
      });
      setNextCursor((res.meta.nextCursor as string | null | undefined) ?? null);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not load more bids", type: "error" });
    } finally {
      setLoadingMore(false);
    }
  }, [accountId, nextCursor, filters, zone]);

  const exportSheet = async () => {
    if (accountId == null || problem || exportTooLong) return;
    setExporting(true);
    try {
      // The sheet holds what the list shows: with no result chosen that is every state, failed bids included.
      const qs = baseQuery(filters, zone);
      qs.set("status", filters.status);
      const blob = await apiBlob(`/accounts/${accountId}/bids/export?${qs}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bids-${filters.from}-to-${filters.to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toaster.create({ title: "Spreadsheet downloaded", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "The spreadsheet could not be made", type: "error" });
    } finally {
      setExporting(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const change = (patch: Partial<BidFilterValue>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <Stack gap={4} minW={0}>
      <PageHeader
        title="Bid History"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setTick((t) => t + 1)} loading={loading} aria-label="Refresh bids">
              <LuRefreshCw size={14} />
              Refresh
            </Button>
            <Button size="sm" variant="outline" loading={exporting} disabled={Boolean(problem) || exportTooLong} onClick={() => void exportSheet()} title={exportTooLong ? `A spreadsheet covers up to ${MAX_EXPORT_DAYS} days. Choose fewer dates to export.` : "Download what is listed as a spreadsheet"}>
              <LuDownload size={14} />
              Export xlsx
            </Button>
          </>
        }
      />

      <BidFilters value={filters} zone={zone} onChange={change} onClear={() => setFilters(baseline)} dirty={dirty} />
      {exportTooLong ? (
        <Text fontSize="xs" color="fg.muted">
          Spreadsheets cover up to {MAX_EXPORT_DAYS} days; the list below can cover more.
        </Text>
      ) : null}

      {problem ? null : <BidSummaryBar summary={summary} loading={loading} status={filters.status} onStatus={(s) => change({ status: s })} />}

      {problem ? (
        <Text fontSize="sm" color="fg.muted">
          {problem}
        </Text>
      ) : (
        <>
          <HStack justify="space-between" minH="1.5em">
            <Text fontSize="xs" color="fg.muted" className="tabular-nums" data-testid="bids-count" aria-live="polite">
              {loading && rows.length === 0 ? "Loading…" : `Showing ${rows.length} of ${total}`}
            </Text>
            <Text fontSize="xs" color="fg.muted">
              Newest first · times in {zone}
            </Text>
          </HStack>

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
                    <EmptyState.Title fontSize="md">{dirty ? "No bids match these filters" : "No bids in this range"}</EmptyState.Title>
                    <EmptyState.Description fontSize="sm">{dirty ? "Widen the dates or clear the filters to see more." : "Choose a longer range, or place a bid from Search Projects."}</EmptyState.Description>
                    {dirty ? (
                      <Button size="sm" variant="outline" onClick={() => setFilters(baseline)}>
                        Clear filters
                      </Button>
                    ) : null}
                  </EmptyState.Content>
                </EmptyState.Root>
              </Card.Body>
            </Card.Root>
          ) : (
            <>
              <MyBidsTable rows={rows} onViewBid={setOpenBid} />
              {nextCursor ? (
                <Button alignSelf="center" size="sm" variant="outline" loading={loadingMore} onClick={() => void loadMore()}>
                  Load {Math.min(PAGE_SIZE, total - rows.length)} more
                </Button>
              ) : null}
            </>
          )}
        </>
      )}

      <BidDrawer accountId={accountId} bidId={openBid} onClose={() => setOpenBid(null)} />
    </Stack>
  );
}
