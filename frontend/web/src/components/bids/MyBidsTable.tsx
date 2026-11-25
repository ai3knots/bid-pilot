import { Badge, Box, Button, HStack, Text, VStack } from "@chakra-ui/react";
import { useMemo, useState } from "react";
import type { BidRow } from "@/api/types";

type SortKey = "time" | "title" | "amount";

function flagEmoji(cc: string | null | undefined): string {
  if (!cc || cc.length !== 2) return "·";
  const base = 0x1f1e6;
  return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => base + c.charCodeAt(0) - 65));
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDiff(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} m`;
  if (seconds < 86400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return m > 0 ? `${h} h ${m} m` : `${h} h`;
  }
  const days = Math.floor(seconds / 86400);
  const h = Math.round((seconds % 86400) / 3600);
  return h > 0 ? `${days} d ${h} h` : `${days} d`;
}

function money(n: number | null | undefined, currency?: string): string {
  if (n == null || Number.isNaN(n)) return "—";
  const formatted = n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${formatted} ${currency}` : formatted;
}

function budgetRange(b: BidRow): string {
  const { min, max } = b.budget;
  if (min == null && max == null) return "—";
  if (min != null && max != null) return `${money(min)} – ${money(max)} ${b.currency}`;
  if (min != null) return `${money(min)}+ ${b.currency}`;
  return `≤ ${money(max)} ${b.currency}`;
}

function projectHref(b: BidRow): string {
  return b.link ?? (b.seoUrl ? `https://www.freelancer.com/projects/${b.seoUrl}` : `https://www.freelancer.com/projects/${b.freelancerProjectId}`);
}

function SortMark({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  return (
    <span className={`bp-sort ${active ? "bp-sort--on" : ""}`} aria-hidden>
      {active ? (dir === "asc" ? "▲" : "▼") : "⇅"}
    </span>
  );
}

export function MyBidsTable({
  rows,
  onViewBid,
  detail,
}: {
  rows: BidRow[];
  onViewBid: (id: number) => void;
  detail: { id: number; text: string } | null;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("time");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const sorted = useMemo(() => {
    const list = [...rows];
    const mul = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (sortKey === "title") return mul * a.title.localeCompare(b.title);
      if (sortKey === "amount") return mul * (a.amount - b.amount);
      const ta = new Date(a.placedAt ?? a.createdAt).getTime();
      const tb = new Date(b.placedAt ?? b.createdAt).getTime();
      return mul * (ta - tb);
    });
    return list;
  }, [rows, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "title" ? "asc" : "desc");
    }
  };

  if (rows.length === 0) {
    return (
      <Box className="bp-bids-empty" py={10} textAlign="center">
        <Text color="fg.muted">No bids yet for this range.</Text>
      </Box>
    );
  }

  return (
    <Box className="bp-bids-wrap" overflowX="auto">
      <table className="bp-bids-table">
        <thead>
          <tr>
            <th>
              <button type="button" className="bp-th-btn" onClick={() => toggleSort("time")}>
                Time <SortMark active={sortKey === "time"} dir={sortDir} />
              </button>
            </th>
            <th>
              <button type="button" className="bp-th-btn" onClick={() => toggleSort("title")}>
                Project Title <SortMark active={sortKey === "title"} dir={sortDir} />
              </button>
            </th>
            <th>
              <button type="button" className="bp-th-btn" onClick={() => toggleSort("amount")}>
                Bid Amount <SortMark active={sortKey === "amount"} dir={sortDir} />
              </button>
            </th>
            <th>
              <span className="bp-th-label">
                User Details <span className="bp-sort">⇅</span>
              </span>
            </th>
            <th>
              <span className="bp-th-label">
                View Bid <span className="bp-sort">⇅</span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((b) => {
            const isHourly = b.periodUnit === "hr_week" || (b.projectType ?? "").toLowerCase() === "hourly";
            const bidAt = b.placedAt ?? b.createdAt;
            const rating = b.client?.rating;
            const reviews = b.client?.reviewCount;
            const unrated = rating == null && (reviews == null || reviews === 0);
            const cityCountry = [b.client?.city, b.client?.country].filter(Boolean).join(", ");
            return (
              <tr key={b.id} data-testid="bid-row">
                <td className="bp-bids-time">
                  <div>Bid: {formatWhen(bidAt)}</div>
                  <div>Proj: {formatWhen(b.postedAt)}</div>
                  <div>Diff: {formatDiff(b.secondsAfterPosting)}</div>
                </td>
                <td className="bp-bids-project">
                  <HStack align="start" gap={2} mb={1} flexWrap="wrap">
                    <Badge
                      className={isHourly ? "bp-type-hourly" : "bp-type-fixed"}
                      rounded="md"
                      px={2}
                      fontSize="xs"
                      fontWeight="700"
                      textTransform="capitalize"
                    >
                      {isHourly ? "Hourly" : "Fixed"}
                    </Badge>
                    <a className="bp-bids-title" href={projectHref(b)} target="_blank" rel="noreferrer">
                      {b.title}
                    </a>
                  </HStack>
                  {b.summary && <p className="bp-bids-summary">{b.summary}</p>}
                  <p className="bp-bids-skills">
                    <span className="bp-bids-skills-label">Skills:</span>{" "}
                    {(b.skills ?? []).map((s) => s.name).join(", ") || "—"}
                  </p>
                </td>
                <td className="bp-bids-amount">
                  <div className="bp-bids-amount-main">
                    Bid: {money(b.amount, b.currency)}{" "}
                    <span className="bp-bids-amount-period">
                      ({isHourly ? `in ${b.periodDays} hr/week` : `in ${b.periodDays} Days`})
                    </span>
                  </div>
                  <div>
                    Avg: {money(b.avgBidAtBid, b.currency)}
                    {b.bidCountAtBid != null ? ` (${b.bidCountAtBid} bids)` : ""}
                  </div>
                  <div>Budget: {budgetRange(b)}</div>
                </td>
                <td className="bp-bids-user">
                  <VStack align="start" gap={1}>
                    <Text fontSize="lg" lineHeight="1" title={cityCountry || "Unknown"}>
                      {flagEmoji(b.client?.country)}
                    </Text>
                    <Badge
                      className={unrated || (reviews ?? 0) === 0 ? "bp-pill-bad" : "bp-pill-good"}
                      rounded="md"
                      fontSize="xs"
                      fontWeight="700"
                    >
                      {reviews == null && rating == null ? "0 reviews" : `${reviews ?? 0} review${(reviews ?? 0) === 1 ? "" : "s"}`}
                    </Badge>
                    <Badge
                      className={unrated || (rating ?? 0) <= 0 ? "bp-pill-bad" : "bp-pill-good"}
                      rounded="md"
                      fontSize="xs"
                      fontWeight="700"
                    >
                      {rating == null ? "0.00 star" : `${rating.toFixed(2)} star`}
                    </Badge>
                  </VStack>
                </td>
                <td className="bp-bids-actions">
                  <VStack align="start" gap={1}>
                    <Button variant="plain" size="xs" className="bp-link-view" onClick={() => onViewBid(b.id)}>
                      View bid
                    </Button>
                    {b.sealed ? (
                      <span className="bp-link-sealed">Sealed Bid</span>
                    ) : (
                      <span className="bp-link-sealed bp-link-sealed--off">Open bid</span>
                    )}
                    <Text fontSize="xs" color="fg.muted">
                      {b.status}
                      {b.kind === "ai" ? " · AI" : ""}
                    </Text>
                  </VStack>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {detail && (
        <Box mt={3} p={3} bg="bg.muted" rounded="md" role="dialog" aria-label="Bid detail" className="bp-bid-detail">
          <HStack justify="space-between" mb={2}>
            <Text fontWeight="700" fontSize="sm">
              Proposal
            </Text>
            <Button size="xs" variant="ghost" onClick={() => onViewBid(detail.id)}>
              Close
            </Button>
          </HStack>
          <Text fontSize="sm" whiteSpace="pre-wrap">
            {detail.text}
          </Text>
        </Box>
      )}
    </Box>
  );
}
