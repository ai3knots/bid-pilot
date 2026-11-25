import { Button, HStack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { AccountSkill, FeedProject } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { ProjectReportModal } from "@/components/projects/ProjectReportModal";
import { ProjectSearchCard, type PreviewState } from "@/components/projects/ProjectSearchCard";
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
  const [decision, setDecision] = useState("");
  const [listings, setListings] = useState<string[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportLink, setReportLink] = useState("");

  const projectType = fixedOn === hourlyOn ? "" : fixedOn ? "fixed" : "hourly";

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
        if (decision) qs.set("decision", decision);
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

  // Backup poll while the tab is visible — covers missed SSE and keeps facts fresh between ingest cycles.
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
    setDecision("");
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
      const { data } = await api<{ bid: { status: string; amount: number }; simulated: boolean }>(`/accounts/${accountId}/projects/${projectId}/bids`, {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: body,
      });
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

  if (accountId == null) return <Text>Connect a Freelancer account to see the feed.</Text>;

  return (
    <div className="bp-search">
      <PageHeader
        title="Search Projects"
        description="Matched Freelancer projects for this account."
        actions={
          <HStack>
            <Text fontSize="sm" data-testid="sse-status" color={sseStatus === "error" ? "red.600" : "fg.muted"}>
              SSE: {sseStatus}
            </Text>
            <Button size="sm" variant="outline" onClick={() => openReport()}>
              Project Report
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()} loading={loading}>
              Refresh
            </Button>
          </HStack>
        }
      />

      <form
        className="bp-search-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(qDraft.trim());
        }}
      >
        <input
          aria-label="Search projects"
          className="bp-search-input"
          placeholder="Search by title or description…"
          value={qDraft}
          onChange={(e) => setQDraft(e.target.value)}
        />
        <Button type="submit" className="bp-search-submit" colorPalette="blue">
          Search
        </Button>
      </form>

      <div className="bp-filter-policies">
        <div className="bp-filter-policies__head">
          <span>Filter Policies</span>
          <button type="button" className="bp-filter-clear" onClick={clearFilters}>
            Clear
          </button>
        </div>
        <div className="bp-filter-policies__grid">
          <fieldset>
            <legend>Project Types</legend>
            <label>
              <input
                type="checkbox"
                aria-label="Project type fixed"
                checked={fixedOn}
                onChange={(e) => setFixedOn(e.target.checked)}
              />{" "}
              Fixed Price
            </label>
            <label>
              <input
                type="checkbox"
                aria-label="Project type hourly"
                checked={hourlyOn}
                onChange={(e) => setHourlyOn(e.target.checked)}
              />{" "}
              Hourly
            </label>
          </fieldset>
          <fieldset>
            <legend>Match Decision</legend>
            <label>
              <input
                type="radio"
                name="decision"
                aria-label="Decision filter any"
                checked={decision === ""}
                onChange={() => setDecision("")}
              />{" "}
              Any
            </label>
            <label>
              <input
                type="radio"
                name="decision"
                aria-label="Decision filter"
                value="would_bid"
                checked={decision === "would_bid"}
                onChange={() => setDecision("would_bid")}
              />{" "}
              Would bid
            </label>
            <label>
              <input
                type="radio"
                name="decision"
                aria-label="Decision filter skip"
                checked={decision === "skip"}
                onChange={() => setDecision("skip")}
              />{" "}
              Skip
            </label>
            <label>
              <input
                type="radio"
                name="decision"
                aria-label="Decision filter pending"
                checked={decision === "pending"}
                onChange={() => setDecision("pending")}
              />{" "}
              Pending
            </label>
          </fieldset>
          <fieldset>
            <legend>Listing Type</legend>
            {LISTING_OPTS.map((opt) => (
              <label key={opt.id}>
                <input
                  type="checkbox"
                  aria-label={`Listing filter ${opt.label}`}
                  checked={listings.includes(opt.id)}
                  onChange={() => toggleListing(opt.id)}
                />{" "}
                {opt.label}
              </label>
            ))}
          </fieldset>
        </div>
        <div className="bp-filter-policies__foot">
          <Button
            size="sm"
            colorPalette="teal"
            aria-label="Apply filters"
            onClick={() => setQ(qDraft.trim())}
          >
            Apply filters
          </Button>
        </div>
      </div>

      {error && (
        <Text color="red.700" mb={3} role="alert">
          {error}
          <Button size="xs" variant="outline" ml={2} onClick={() => void load()}>
            Retry
          </Button>
        </Text>
      )}
      {loading && items.length === 0 && (
        <Text color="fg.muted" mb={3}>
          Loading projects…
        </Text>
      )}
      {items.length === 0 && !loading && !error && (
        <Text color="fg.muted" mb={3}>
          No matching projects right now. Adjust filters, or wait for the ingest worker to sync Freelancer.
        </Text>
      )}

      <div className="bp-search-list">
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
            onViewReport={() => openReport(p.link)}
          />
        ))}
      </div>

      <ProjectReportModal open={reportOpen} initialLink={reportLink} onClose={() => setReportOpen(false)} />

      <div className="bp-search-pager">
        <Button size="sm" variant="outline" disabled={!nextCursor || loading} onClick={() => void load({ cursor: nextCursor, append: true })}>
          Next
        </Button>
        <Text fontSize="xs" color="fg.muted">
          Showing {items.length}
          {nextCursor ? "+" : ""} projects
        </Text>
      </div>
    </div>
  );
}
