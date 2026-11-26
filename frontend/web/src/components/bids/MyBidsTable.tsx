import {
  Badge,
  Button,
  CloseButton,
  Dialog,
  EmptyState,
  HStack,
  Link as ChakraLink,
  Portal,
  Stack,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuArrowDown, LuArrowUp, LuArrowUpDown, LuExternalLink, LuInbox } from "react-icons/lu";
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

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <LuArrowUpDown size={13} />;
  return dir === "asc" ? <LuArrowUp size={13} /> : <LuArrowDown size={13} />;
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
      <EmptyState.Root py={8}>
        <EmptyState.Content>
          <EmptyState.Indicator>
            <LuInbox />
          </EmptyState.Indicator>
          <EmptyState.Title fontSize="md">No bids in this range</EmptyState.Title>
          <EmptyState.Description fontSize="sm">
            Adjust the date filter above or place bids from Search Projects.
          </EmptyState.Description>
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  return (
    <>
      <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs">
        <Table.Root size="md" interactive>
          <Table.Header bg="bg.subtle">
            <Table.Row>
              <Table.ColumnHeader minW="185px">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  px={1.5}
                  fontWeight="semibold"
                  color={sortKey === "time" ? "brand.fg" : "fg"}
                  onClick={() => toggleSort("time")}
                >
                  Time <SortIcon active={sortKey === "time"} dir={sortDir} />
                </Button>
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="290px">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  px={1.5}
                  fontWeight="semibold"
                  color={sortKey === "title" ? "brand.fg" : "fg"}
                  onClick={() => toggleSort("title")}
                >
                  Project Title <SortIcon active={sortKey === "title"} dir={sortDir} />
                </Button>
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="205px">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  px={1.5}
                  fontWeight="semibold"
                  color={sortKey === "amount" ? "brand.fg" : "fg"}
                  onClick={() => toggleSort("amount")}
                >
                  Bid Amount <SortIcon active={sortKey === "amount"} dir={sortDir} />
                </Button>
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="135px" fontSize="sm" fontWeight="semibold">
                User Details
              </Table.ColumnHeader>
              <Table.ColumnHeader minW="125px" fontSize="sm" fontWeight="semibold">
                View Bid
              </Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {sorted.map((b) => {
              const isHourly = b.periodUnit === "hr_week" || (b.projectType ?? "").toLowerCase() === "hourly";
              const bidAt = b.placedAt ?? b.createdAt;
              const rating = b.client?.rating;
              const reviews = b.client?.reviewCount;
              const unrated = rating == null && (reviews == null || reviews === 0);
              const cityCountry = [b.client?.city, b.client?.country].filter(Boolean).join(", ");
              return (
                <Table.Row key={b.id} data-testid="bid-row" _hover={{ bg: "bg.subtle" }}>
                  <Table.Cell verticalAlign="top" className="tabular-nums">
                    <Stack gap={1} fontSize="xs" color="fg.muted">
                      <Text color="fg" fontWeight="medium">
                        Bid: {formatWhen(bidAt)}
                      </Text>
                      <Text>Proj: {formatWhen(b.postedAt)}</Text>
                      <Text>Diff: {formatDiff(b.secondsAfterPosting)}</Text>
                    </Stack>
                  </Table.Cell>

                  <Table.Cell verticalAlign="top">
                    <Stack gap={2}>
                      <HStack align="center" gap={2} flexWrap="wrap">
                        <Badge
                          size="sm"
                          variant="subtle"
                          colorPalette={isHourly ? "orange" : "brand"}
                        >
                          {isHourly ? "Hourly" : "Fixed"}
                        </Badge>
                        <ChakraLink
                          href={projectHref(b)}
                          target="_blank"
                          rel="noreferrer"
                          fontSize="sm"
                          fontWeight="semibold"
                          color="fg"
                          display="inline-flex"
                          alignItems="center"
                          gap={1.5}
                          _hover={{ color: "brand.fg", textDecoration: "underline" }}
                        >
                          {b.title}
                          <LuExternalLink size={13} aria-hidden="true" />
                        </ChakraLink>
                      </HStack>
                      {b.summary ? (
                        <Text fontSize="xs" color="fg.muted" lineClamp={2}>
                          {b.summary}
                        </Text>
                      ) : null}
                      <Text fontSize="xs" color="fg.muted">
                        <Text as="span" fontWeight="medium" color="fg">
                          Skills:{" "}
                        </Text>
                        {(b.skills ?? []).map((s) => s.name).join(", ") || "—"}
                      </Text>
                    </Stack>
                  </Table.Cell>

                  <Table.Cell verticalAlign="top" className="tabular-nums">
                    <Stack gap={1} fontSize="xs" color="fg.muted">
                      <Text fontSize="sm" fontWeight="semibold" color="fg">
                        {money(b.amount, b.currency)}{" "}
                        <Text as="span" fontSize="xs" fontWeight="normal" color="fg.muted">
                          ({isHourly ? `${b.periodDays} hr/wk` : `${b.periodDays} Days`})
                        </Text>
                      </Text>
                      <Text>
                        Avg: {money(b.avgBidAtBid, b.currency)}
                        {b.bidCountAtBid != null ? ` (${b.bidCountAtBid} bids)` : ""}
                      </Text>
                      <Text>Budget: {budgetRange(b)}</Text>
                    </Stack>
                  </Table.Cell>

                  <Table.Cell verticalAlign="top">
                    <VStack align="start" gap={1.5}>
                      <Text fontSize="md" lineHeight="1" title={cityCountry || "Unknown"}>
                        {flagEmoji(b.client?.country)}
                      </Text>
                      <Badge
                        size="sm"
                        variant="subtle"
                        colorPalette={unrated || (reviews ?? 0) === 0 ? "red" : "green"}
                      >
                        {reviews == null && rating == null
                          ? "0 reviews"
                          : `${reviews ?? 0} review${(reviews ?? 0) === 1 ? "" : "s"}`}
                      </Badge>
                      <Badge
                        size="sm"
                        variant="subtle"
                        colorPalette={unrated || (rating ?? 0) <= 0 ? "red" : "green"}
                      >
                        {rating == null ? "0.00 star" : `${rating.toFixed(2)} star`}
                      </Badge>
                    </VStack>
                  </Table.Cell>

                  <Table.Cell verticalAlign="top">
                    <VStack align="start" gap={1.5}>
                      <Button
                        size="xs"
                        variant="outline"
                        colorPalette="brand"
                        onClick={() => onViewBid(b.id)}
                      >
                        View bid
                      </Button>
                      <Badge
                        size="sm"
                        variant="subtle"
                        colorPalette={b.sealed ? "purple" : "gray"}
                      >
                        {b.sealed ? "Sealed Bid" : "Open bid"}
                      </Badge>
                      <Text fontSize="xs" color="fg.muted">
                        {b.status}
                        {b.kind === "ai" ? " · AI" : ""}
                      </Text>
                      {b.profile ? (
                        <Badge size="sm" variant="subtle" colorPalette="brand" title="The Freelancer profile this bid was linked to">
                          Profile: {b.profile.name}
                        </Badge>
                      ) : null}
                    </VStack>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      <Dialog.Root
        open={Boolean(detail)}
        placement="center"
        size="lg"
        onOpenChange={(d) => {
          if (!d.open && detail) onViewBid(detail.id);
        }}
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content aria-label="Bid detail" maxW="660px" mx={4} overscrollBehavior="contain">
              <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={6} py={4}>
                <Dialog.Title fontSize="md" fontWeight="semibold">
                  Bid detail
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" aria-label="Close" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body px={6} py={5}>
                <Text fontSize="sm" whiteSpace="pre-wrap" lineHeight="1.65" color="fg">
                  {detail?.text}
                </Text>
              </Dialog.Body>
              <Dialog.Footer borderTopWidth="1px" borderColor="border.muted" px={6} py={3.5}>
                <Button size="sm" variant="outline" onClick={() => detail && onViewBid(detail.id)}>
                  Close
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}
