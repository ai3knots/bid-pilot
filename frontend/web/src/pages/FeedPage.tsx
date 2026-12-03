import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapsible,
  EmptyState,
  HStack,
  Input,
  InputGroup,
  SegmentGroup,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuChevronDown, LuChevronUp, LuFileSearch, LuRefreshCw, LuSearch, LuSlidersHorizontal } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { AccountSkill, FeedProject } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { ProjectReportModal } from "@/components/projects/ProjectReportModal";
import { ProjectSearchCard, type PreviewState } from "@/components/projects/ProjectSearchCard";
import { SignNdaModal, type SignNdaTarget } from "@/components/projects/SignNdaModal";
import { Checkbox } from "@/components/ui/checkbox";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";
import { useLiveEvents } from "@/events/EventsContext";

const LISTING_OPTS = [
  { id: "featured", label: "Featured" },
  { id: "urgent", label: "Urgent" },
  { id: "sealed", label: "Sealed" },
  { id: "recruiter", label: "Recruiter" },
  { id: "nda", label: "NDA" },
  { id: "ip", label: "IP Agreement" },
] as const;

const DECISION_OPTS = [
  { value: "all", label: "Any", ariaLabel: "Decision filter any" },
  { value: "would_bid", label: "Would bid", ariaLabel: "Decision filter" },
  { value: "skip", label: "Skip", ariaLabel: "Decision filter skip" },
  { value: "pending", label: "Pending", ariaLabel: "Decision filter pending" },
] as const;

export function FeedPage() {
  const { accountId } = useAccount();
  const { sseStatus, subscribe } = useLiveEvents();
  const [items, setItems] = useState<FeedProject[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [fixedOn, setFixedOn] = useState(false);
  const [hourlyOn, setHourlyOn] = useState(false);
  const [decision, setDecision] = useState("all");
  const [listings, setListings] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportLink, setReportLink] = useState("");
  const [ndaTarget, setNdaTarget] = useState<SignNdaTarget | null>(null);

  const projectType = fixedOn === hourlyOn ? "" : fixedOn ? "fixed" : "hourly";
  const activeFilterCount = (fixedOn ? 1 : 0) + (hourlyOn ? 1 : 0) + (decision !== "all" ? 1 : 0) + listings.length;

  const openReport = (link?: string | null) => {
    setReportLink(link ?? "");
    setReportOpen(true);
  };

  const load = useCallback(
    async (opts: { cursor?: string | null; append?: boolean } = {}) => {
      if (accountId == null) return;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ limit: "25" });
        if (opts.cursor) qs.set("cursor", opts.cursor);
        if (decision && decision !== "all") qs.set("decision", decision);
        if (projectType) qs.set("projectType", projectType);
        if (listings.length) qs.set("listing", listings.join(","));
        if (q.trim()) qs.set("q", q.trim());
        const res = await api<FeedProject[]>(`/accounts/${accountId}/projects?${qs}`);
        setItems((prev) => (opts.append ? [...prev, ...res.data] : res.data));
        setNextCursor((res.meta.nextCursor as string | null | undefined) ?? null);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Failed to load feed");
      } finally {
        setLoading(false);
      }
    },
    [accountId, decision, projectType, listings, q],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (accountId == null) {
      setSkills([]);
      return;
    }
    void api<AccountSkill[]>(`/accounts/${accountId}/skills`)
      .then((r) => setSkills(r.data))
      .catch(() => setSkills([]));
  }, [accountId]);

  const includedSkillIds = useMemo(
    () => new Set(skills.filter((s) => s.state === "included" && s.enabled).map((s) => s.skillId)),
    [skills],
  );
  const excludedSkillIds = useMemo(
    () => new Set(skills.filter((s) => s.state === "excluded").map((s) => s.skillId)),
    [skills],
  );

  useEffect(() => {
    return subscribe((ev) => {
      if (ev.type === "project.matched" || ev.type === "project.updated") {
        void load();
      }
      if (ev.type === "bid.result") {
        void load();
        toaster.create({ title: "Bid result", type: "success" });
      }
    });
  }, [subscribe, load]);

  useEffect(() => {
    if (accountId == null) return;
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    const id = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [accountId, load]);

  const clearFilters = () => {
    setQ("");
    setQDraft("");
    setFixedOn(false);
    setHourlyOn(false);
    setDecision("all");
    setListings([]);
  };

  const toggleListing = (id: string) => {
    setListings((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const previewBid = async (projectId: number, skillId?: number) => {
    if (accountId == null) return;
    setBusyId(projectId);
    try {
      const { data } = await api<{
        plan: { ok: true; amount: number; periodDays: number; proposal: { text: string }; skill?: { id: number } } | { ok: false; reason: string };
      }>(`/accounts/${accountId}/projects/${projectId}/preview-bid`, {
        method: "POST",
        json: skillId !== undefined ? { skillId } : {},
      });
      if (!data.plan.ok) {
        toaster.create({ title: `Preview: ${data.plan.reason}`, type: "warning" });
        return;
      }
      setPreview({
        projectId,
        skillId: skillId ?? data.plan.skill?.id,
        text: data.plan.proposal.text,
        amount: data.plan.amount,
        periodDays: data.plan.periodDays,
      });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Preview failed", type: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const placeBid = async (projectId: number, body: Record<string, unknown> = {}) => {
    if (accountId == null) return;
    setBusyId(projectId);
    try {
      const { data } = await api<{ bid: { status: string; amount: number }; simulated: boolean }>(
        `/accounts/${accountId}/projects/${projectId}/bids`,
        {
          method: "POST",
          headers: { "Idempotency-Key": newIdempotencyKey() },
          json: body,
        },
      );
      toaster.create({
        title: `Bid ${data.bid.status}`,
        description: data.simulated ? `Simulated · ${data.bid.amount}` : String(data.bid.amount),
        type: "success",
      });
      setPreview(null);
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Place bid failed", type: "error" });
    } finally {
      setBusyId(null);
    }
  };

  if (accountId == null) {
    return <Text color="fg.muted">Connect a Freelancer account to see the feed.</Text>;
  }

  return (
    <Stack gap={4}>
      <PageHeader
        title="Search Projects"
        actions={
          <HStack gap={2} flexWrap="wrap">
            <Badge
              data-testid="sse-status"
              size="sm"
              variant="subtle"
              colorPalette={sseStatus === "error" ? "red" : sseStatus === "open" ? "green" : "gray"}
            >
              SSE: {sseStatus}
            </Badge>
            <Button size="sm" variant="outline" onClick={() => openReport()}>
              <LuFileSearch size={14} />
              Project Report
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()} loading={loading}>
              <LuRefreshCw size={14} />
              Refresh
            </Button>
          </HStack>
        }
      />

      <Box
        as="form"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(qDraft.trim());
        }}
      >
        <HStack gap={2}>
          <InputGroup flex="1" startElement={<LuSearch size={15} />}>
            <Input
              aria-label="Search projects"
              size="md"
              placeholder="Search by title or description…"
              value={qDraft}
              onChange={(e) => setQDraft(e.target.value)}
              bg="bg.panel"
            />
          </InputGroup>
          <Button type="submit" size="md" colorPalette="brand">
            Search
          </Button>
        </HStack>
      </Box>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Collapsible.Root open={filtersOpen} onOpenChange={(d) => setFiltersOpen(d.open)} lazyMount unmountOnExit>
          <Card.Header
            px={5}
            py={3}
            borderBottomWidth={filtersOpen ? "1px" : "0px"}
            borderColor="border.muted"
            bg="bg.subtle"
          >
            <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
              <HStack gap={2.5}>
                <LuSlidersHorizontal size={15} aria-hidden="true" />
                <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" letterSpacing="0.05em" color="fg.muted">
                  Filter Policies
                </Text>
                {activeFilterCount > 0 ? (
                  <Badge size="xs" variant="solid" colorPalette="brand" className="tabular-nums">
                    {activeFilterCount} active
                  </Badge>
                ) : null}
              </HStack>
              <HStack gap={2}>
                {activeFilterCount > 0 || q ? (
                  <Button type="button" size="xs" variant="ghost" onClick={clearFilters}>
                    Clear
                  </Button>
                ) : null}
                <Collapsible.Trigger asChild>
                  <Button type="button" size="xs" variant="outline" aria-label={filtersOpen ? "Hide filters" : "Show filters"}>
                    {filtersOpen ? "Hide filters" : "Show filters"}
                    {filtersOpen ? <LuChevronUp size={14} /> : <LuChevronDown size={14} />}
                  </Button>
                </Collapsible.Trigger>
              </HStack>
            </HStack>
          </Card.Header>
          <Collapsible.Content>
            <Card.Body p={5}>
              <SimpleGrid columns={{ base: 1, md: 3 }} gap={5}>
                <Stack gap={2.5}>
                  <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                    Project Types
                  </Text>
                  <Stack gap={2}>
                    <Checkbox
                      size="sm"
                      checked={fixedOn}
                      onCheckedChange={(d) => setFixedOn(Boolean(d.checked))}
                    >
                      <Text fontSize="sm">Fixed Price</Text>
                    </Checkbox>
                    <Checkbox
                      size="sm"
                      checked={hourlyOn}
                      onCheckedChange={(d) => setHourlyOn(Boolean(d.checked))}
                    >
                      <Text fontSize="sm">Hourly</Text>
                    </Checkbox>
                  </Stack>
                </Stack>

                <Stack gap={2.5}>
                  <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                    Match Decision
                  </Text>
                  <SegmentGroup.Root
                    size="sm"
                    colorPalette="brand"
                    value={decision}
                    onValueChange={(d) => setDecision(d.value ?? "all")}
                    w="fit-content"
                    maxW="full"
                    overflowX="auto"
                  >
                    <SegmentGroup.Indicator />
                    {DECISION_OPTS.map((opt) => (
                      <SegmentGroup.Item key={opt.value} value={opt.value} cursor="pointer">
                        <SegmentGroup.ItemText>{opt.label}</SegmentGroup.ItemText>
                        <SegmentGroup.ItemHiddenInput aria-label={opt.ariaLabel} />
                      </SegmentGroup.Item>
                    ))}
                  </SegmentGroup.Root>
                </Stack>

                <Stack gap={2.5}>
                  <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                    Listing Type
                  </Text>
                  <SimpleGrid columns={2} gap={2}>
                    {LISTING_OPTS.map((opt) => (
                      <Checkbox
                        key={opt.id}
                        size="sm"
                        checked={listings.includes(opt.id)}
                        onCheckedChange={() => toggleListing(opt.id)}
                      >
                        <Text fontSize="sm">{opt.label}</Text>
                      </Checkbox>
                    ))}
                  </SimpleGrid>
                </Stack>
              </SimpleGrid>
            </Card.Body>
            <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle" justifyContent="flex-end">
              <Button
                size="sm"
                colorPalette="brand"
                aria-label="Apply filters"
                onClick={() => setQ(qDraft.trim())}
              >
                Apply filters
              </Button>
            </Card.Footer>
          </Collapsible.Content>
        </Collapsible.Root>
      </Card.Root>

      {error ? (
        <Alert.Root status="error" variant="subtle" rounded="md" role="alert">
          <Alert.Indicator />
          <Alert.Content>
            <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
              <Alert.Description fontSize="sm">{error}</Alert.Description>
              <Button size="xs" variant="outline" onClick={() => void load()}>
                Retry
              </Button>
            </HStack>
          </Alert.Content>
        </Alert.Root>
      ) : null}

      {loading && items.length === 0 ? <CardSkeleton count={3} /> : null}

      {items.length === 0 && !loading && !error ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={4}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuSearch />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No matching projects right now</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Adjust filters above, or wait for the ingest worker to sync new projects from Freelancer.
                </EmptyState.Description>
                <Button size="sm" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : null}

      <Stack gap={3}>
        {items.map((p) => (
          <ProjectSearchCard
            key={p.id}
            project={p}
            busy={busyId === p.id}
            preview={preview?.projectId === p.id ? preview : null}
            includedSkillIds={includedSkillIds}
            excludedSkillIds={excludedSkillIds}
            onPreview={(skillId) => void previewBid(p.id, skillId)}
            onPlace={() => void placeBid(p.id)}
            onPlaceSkill={(skillId) => void placeBid(p.id, { skillId })}
            onPreviewChange={setPreview}
            onPlaceCustom={() =>
              preview &&
              void placeBid(p.id, { text: preview.text, amount: preview.amount, periodDays: preview.periodDays })
            }
            onSignNda={(skillId) =>
              setNdaTarget({ projectId: p.id, title: p.title, currency: p.currency, type: p.projectType || p.type || "", link: p.link ?? null, ...(skillId !== undefined ? { skillId } : {}) })
            }
            onViewReport={() => openReport(p.link)}
          />
        ))}
      </Stack>

      {ndaTarget ? <SignNdaModal key={ndaTarget.projectId} accountId={accountId} target={ndaTarget} onClose={() => setNdaTarget(null)} onPlaced={() => void load()} /> : null}

      <ProjectReportModal open={reportOpen} initialLink={reportLink} onClose={() => setReportOpen(false)} />

      <HStack justify="space-between" pt={1}>
        <Button
          size="sm"
          variant="outline"
          disabled={!nextCursor || loading}
          onClick={() => void load({ cursor: nextCursor, append: true })}
        >
          Next
        </Button>
        <Text fontSize="xs" color="fg.muted" className="tabular-nums">
          Showing {items.length}
          {nextCursor ? "+" : ""} projects
        </Text>
      </HStack>
    </Stack>
  );
}
