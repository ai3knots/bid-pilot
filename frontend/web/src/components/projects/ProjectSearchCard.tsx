import { Button, HStack, Input, Textarea } from "@chakra-ui/react";
import type { FeedProject } from "@/api/types";

function relativeAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec} second${sec === 1 ? "" : "s"} ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const hr = Math.round(min / 60);
  if (hr < 48) return `${hr} hour${hr === 1 ? "" : "s"} ago`;
  const days = Math.round(hr / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function money(n: number | null | undefined, currency: string): string {
  if (n == null) return "—";
  return `${n.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currency}`;
}

function budgetLabel(p: FeedProject): string {
  const { min, max } = p.budget;
  if (min != null && max != null) return `${money(min, p.currency)} – ${money(max, p.currency)}`;
  if (min != null) return `${money(min, p.currency)}+`;
  if (max != null) return `≤ ${money(max, p.currency)}`;
  return "Budget n/a";
}

function clientStars(p: FeedProject): string {
  const r = p.client?.rating?.entireHistory;
  if (r == null) return "0.00";
  return r.toFixed(2);
}

function clientReviews(p: FeedProject): number {
  return p.client?.reviewCount?.entireHistory ?? 0;
}

function locationOf(p: FeedProject): string {
  return [p.client?.city, p.client?.countryName ?? p.client?.country].filter(Boolean).join(", ") || "Unknown";
}

export interface PreviewState {
  projectId: number;
  skillId?: number;
  text: string;
  amount: number;
  periodDays: number;
}

export function ProjectSearchCard({
  project: p,
  busy,
  preview,
  includedSkillIds,
  excludedSkillIds,
  onPreview,
  onPlace,
  onPlaceSkill,
  onPreviewChange,
  onPlaceCustom,
  onViewReport,
}: {
  project: FeedProject;
  busy: boolean;
  preview: PreviewState | null;
  includedSkillIds?: Set<number>;
  excludedSkillIds?: Set<number>;
  onPreview: (skillId?: number) => void;
  onPlace: () => void;
  onPlaceSkill: (skillId: number) => void;
  onPreviewChange: (next: PreviewState) => void;
  onPlaceCustom: () => void;
  onViewReport?: () => void;
}) {
  const isHourly = (p.projectType || p.type || "").toLowerCase() === "hourly";
  const listing = p.listing;
  const badges: string[] = [];
  if (p.client?.paymentVerified) badges.push("Verified");
  if (listing?.featured) badges.push("Featured");
  if (listing?.urgent) badges.push("Urgent");
  if (listing?.sealed || p.sealed) badges.push("Sealed");
  if (listing?.recruiter) badges.push("Recruiter");
  if (listing?.nda) badges.push("NDA");
  if (listing?.preferredOnly) badges.push("Preferred");
  if (p.aiEligible) badges.push("AI");

  const reviews = clientReviews(p);
  const stars = clientStars(p);
  const rated = p.client?.rating?.entireHistory != null;

  return (
    <article className="bp-search-card" data-testid="feed-card">
      <div className="bp-search-card__main">
        <div className="bp-search-card__title-row">
          <span className={`bp-search-type ${isHourly ? "bp-search-type--hourly" : "bp-search-type--fixed"}`}>
            {isHourly ? "Hourly" : "Fixed"}
          </span>
          {p.link ? (
            <a className="bp-search-title" href={p.link} target="_blank" rel="noreferrer">
              {p.title}
            </a>
          ) : (
            <span className="bp-search-title bp-search-title--plain">{p.title}</span>
          )}
        </div>
        {p.description && <p className="bp-search-desc">{p.description}</p>}
        <div className="bp-search-meta">
          <span>{relativeAge(p.postedAt)}</span>
          <span>ID {p.freelancerProjectId}</span>
          <span>{locationOf(p)}</span>
          {p.decision && <span className={`bp-search-decision bp-search-decision--${p.decision}`}>{p.decision.replace("_", " ")}</span>}
          {onViewReport && (
            <span>
              View detailed project report.{" "}
              <button type="button" className="bp-search-report-link" onClick={onViewReport}>
                View Report
              </button>
            </span>
          )}
        </div>
        <div className="bp-search-skills">
          {(p.skills ?? []).slice(0, 8).map((s) => {
            const isExcluded = excludedSkillIds?.has(s.id) ?? false;
            const isIncluded = includedSkillIds?.has(s.id) ?? false;
            if (isExcluded) {
              return (
                <span key={s.id} className="bp-search-skill bp-search-skill--excluded" title="Excluded skill">
                  {s.name}
                </span>
              );
            }
            if (isIncluded) {
              return (
                <button
                  key={s.id}
                  type="button"
                  className="bp-search-skill bp-search-skill--link"
                  disabled={!!p.myBid || busy}
                  title={`Bid using ${s.name}`}
                  onClick={() => onPlaceSkill(s.id)}
                >
                  {s.name}
                </button>
              );
            }
            return (
              <span key={s.id} className="bp-search-skill">
                {s.name}
              </span>
            );
          })}
        </div>
        {badges.length > 0 && (
          <div className="bp-search-badges">
            {badges.map((b) => (
              <span key={b} className="bp-search-badge">
                {b}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="bp-search-card__stats">
        <div className="bp-search-stat bp-search-stat--bids">
          <strong>{p.bidCount}</strong> bids
        </div>
        <div className={`bp-search-stat ${rated ? "bp-search-stat--ok" : "bp-search-stat--bad"}`}>
          {stars} ★ · {reviews} review{reviews === 1 ? "" : "s"}
        </div>
        {p.myBid ? (
          <div className="bp-search-stat bp-search-stat--ok">Your bid: {p.myBid.status}</div>
        ) : (
          <div className="bp-search-stat">No bid yet</div>
        )}
      </div>

      <div className="bp-search-card__actions">
        <div className="bp-search-budget">{budgetLabel(p)}</div>
        <div className="bp-search-avg">
          Avg {p.bidAvg != null ? money(p.bidAvg, p.currency) : "—"}
          {p.suggested ? ` · suggest ${p.suggested.amount}` : ""}
        </div>
        <Button
          className="bp-btn-bid"
          size="sm"
          colorPalette="green"
          disabled={!!p.myBid}
          loading={busy}
          onClick={onPlace}
        >
          Bid Now
        </Button>
        <Button className="bp-btn-preview" size="sm" variant="outline" loading={busy} onClick={() => onPreview()}>
          Preview
        </Button>
        {p.link && (
          <a className="bp-btn-open" href={p.link} target="_blank" rel="noreferrer">
            Open on Freelancer
          </a>
        )}
      </div>

      {preview?.projectId === p.id && (
        <div className="bp-search-preview" role="dialog" aria-label="Customize bid">
          <HStack gap={2} mb={2} flexWrap="wrap" align="flex-end">
            <label className="text-sm font-medium">
              Skill
              <select
                aria-label="Generate for skill"
                style={{ display: "block", marginTop: 4 }}
                value={preview.skillId ?? ""}
                onChange={(e) => {
                  const sid = e.target.value ? Number(e.target.value) : undefined;
                  onPreview(sid);
                }}
              >
                <option value="">Auto / Random skill</option>
                {(p.skills ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" variant="outline" loading={busy} onClick={() => onPreview(preview.skillId)}>
              Generate Random Bid
            </Button>
          </HStack>
          <HStack gap={3} mb={2} flexWrap="wrap">
            <label className="text-sm font-medium">
              Amount ({p.currency})
              <Input
                type="number"
                mt={1}
                w="140px"
                aria-label="Bid amount"
                value={preview.amount}
                onChange={(e) => onPreviewChange({ ...preview, amount: Number(e.target.value) })}
              />
            </label>
            <label className="text-sm font-medium">
              Period ({isHourly ? "hr/week" : "days"})
              <Input
                type="number"
                mt={1}
                w="120px"
                aria-label="Bid period"
                value={preview.periodDays}
                onChange={(e) => onPreviewChange({ ...preview, periodDays: Number(e.target.value) })}
              />
            </label>
          </HStack>
          <Textarea
            aria-label="Proposal text"
            value={preview.text}
            onChange={(e) => onPreviewChange({ ...preview, text: e.target.value })}
            rows={8}
            mb={2}
          />
          <Button size="sm" colorPalette="teal" loading={busy} onClick={onPlaceCustom}>
            Place customized bid
          </Button>
        </div>
      )}
    </article>
  );
}
