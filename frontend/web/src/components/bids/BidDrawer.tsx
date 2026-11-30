import { Alert, Badge, Box, Button, CloseButton, DataList, Drawer, Flex, Heading, HStack, Link as ChakraLink, Portal, Skeleton, Stack, Table, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { LuCopy, LuExternalLink } from "react-icons/lu";
import { api, ApiError } from "@/api/client";
import type { BidAttempt, BidDetail, BidState } from "@/api/types";
import { toaster } from "@/components/ui/toaster";
import { BidStateBadge } from "./BidStateBadge";
import { budgetRange, fallbackReason, formatDiff, formatExact, isHourly, modeOf, money, PRICE_SOURCE_META, periodText, projectHref, proposalKind, STATE_META } from "./bidMeta";

const OUTCOME_LABEL: Record<string, { label: string; palette: string }> = {
  success: { label: "Accepted", palette: "green" },
  simulated: { label: "Recorded, not sent", palette: "cyan" },
  retry: { label: "Will try again", palette: "yellow" },
  skip: { label: "Skipped", palette: "gray" },
  failed: { label: "Failed", palette: "red" },
};

const ALERT_STATUS: Partial<Record<BidState, "error" | "warning" | "info">> = { failed: "error", vanished: "warning", pending: "warning", withdrawn: "info", simulated: "info" };

function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <Box as="section" data-testid={testId} aria-label={title}>
      <Heading as="h3" size="sm" fontWeight="semibold" mb={2.5}>
        {title}
      </Heading>
      {children}
    </Box>
  );
}

function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <DataList.Root orientation="horizontal" size="sm" gap={2.5}>
      {items.map((i) => (
        <DataList.Item key={i.label}>
          <DataList.ItemLabel minW="140px" color="fg.muted">
            {i.label}
          </DataList.ItemLabel>
          <DataList.ItemValue className="tabular-nums" minW={0} wordBreak="break-word">
            {i.value}
          </DataList.ItemValue>
        </DataList.Item>
      ))}
    </DataList.Root>
  );
}

function Attempts({ attempts }: { attempts: BidAttempt[] }) {
  const retried = attempts.filter((a) => a.outcome === "retry").length;
  return (
    <Stack gap={2}>
      <Text fontSize="sm" color="fg.muted">
        {attempts.length === 1 ? "Tried once." : `Tried ${attempts.length} times${retried > 0 ? `, ${retried} of them to be retried` : ""}.`}
      </Text>
      <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
        <Table.Root size="sm">
          <Table.Header bg="bg.subtle">
            <Table.Row>
              <Table.ColumnHeader>#</Table.ColumnHeader>
              <Table.ColumnHeader>When</Table.ColumnHeader>
              <Table.ColumnHeader>Result</Table.ColumnHeader>
              <Table.ColumnHeader>What Freelancer said</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {attempts.map((a) => {
              const outcome = OUTCOME_LABEL[a.outcome] ?? { label: a.outcome, palette: "gray" };
              return (
                <Table.Row key={a.attemptNo} data-testid="bid-attempt">
                  <Table.Cell className="tabular-nums" verticalAlign="top">
                    {a.attemptNo}
                  </Table.Cell>
                  <Table.Cell className="tabular-nums" verticalAlign="top" whiteSpace="nowrap">
                    <Text fontSize="xs">{formatExact(a.startedAt)}</Text>
                    <Text fontSize="xs" color="fg.muted">
                      {a.durationMs} ms
                    </Text>
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <Badge size="sm" variant="subtle" colorPalette={outcome.palette}>
                      {outcome.label}
                    </Badge>
                    {a.httpStatus != null ? (
                      <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                        HTTP {a.httpStatus}
                      </Text>
                    ) : null}
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    <Text fontSize="xs">{a.message ?? (a.errorCode ? `Code ${a.errorCode}` : a.outcome === "success" || a.outcome === "simulated" ? "No problem." : "—")}</Text>
                    {a.errorCode && a.message ? (
                      <Text fontSize="2xs" color="fg.muted" wordBreak="break-all">
                        {a.errorCode}
                      </Text>
                    ) : null}
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>
    </Stack>
  );
}

function Body({ bid }: { bid: BidDetail }) {
  const mode = modeOf(bid.source);
  const kind = proposalKind(bid);
  const words = bid.text.trim() ? bid.text.trim().split(/\s+/).length : 0;
  const alertStatus = ALERT_STATUS[bid.state];
  const price = bid.priceSource ? PRICE_SOURCE_META[bid.priceSource] : null;
  const client = bid.client;

  const outcomeText = (): string => {
    switch (bid.state) {
      case "failed":
        return bid.reason ?? (bid.errorCode ? `Freelancer or BidPilot reported ${bid.errorCode}.` : "No reason was recorded.");
      case "vanished":
        return `${STATE_META.vanished.explain} BidPilot noticed on ${formatExact(bid.vanishedAt)}.`;
      case "withdrawn":
        return `${STATE_META.withdrawn.explain}${bid.withdrawnAt ? ` Seen on ${formatExact(bid.withdrawnAt)}.` : ""}`;
      default:
        return STATE_META[bid.state].explain;
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bid.text);
      toaster.create({ title: "Proposal copied", type: "success" });
    } catch {
      toaster.create({ title: "Could not copy. Select the text and copy it.", type: "error" });
    }
  };

  return (
    <Stack gap={6}>
      {alertStatus ? (
        <Alert.Root status={alertStatus} data-testid="bid-outcome">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{bid.state === "failed" ? "Why this bid did not go out" : STATE_META[bid.state].label}</Alert.Title>
            <Alert.Description>{outcomeText()}</Alert.Description>
          </Alert.Content>
        </Alert.Root>
      ) : null}

      <Section title="The bid" testId="bid-section-bid">
        <Facts
          items={[
            { label: "Amount", value: <Text fontWeight="semibold">{money(bid.amount, bid.currency)}</Text> },
            { label: isHourly(bid) ? "Hours per week" : "Delivery", value: periodText(bid) },
            { label: bid.placedAt ? "Placed at" : "Reserved at", value: formatExact(bid.placedAt ?? bid.createdAt) },
            { label: "Project posted", value: formatExact(bid.postedAt) },
            { label: "After posting", value: formatDiff(bid.secondsAfterPosting) },
            { label: "Sealed", value: bid.sealed ? <Badge size="sm" variant="subtle" colorPalette="purple">Sealed was requested</Badge> : "No, an open bid" },
            { label: "Freelancer bid", value: bid.freelancerBidId ? `#${bid.freelancerBidId}` : "None" },
          ]}
        />
      </Section>

      <Section title="How it was made" testId="bid-section-how">
        <Facts
          items={[
            { label: "Made by", value: mode.label },
            {
              label: "Proposal",
              value: (
                <Stack gap={1}>
                  <Box>
                    <Badge size="sm" variant="subtle" colorPalette={kind.palette}>
                      {kind.label}
                    </Badge>
                  </Box>
                  {bid.ai?.model ? (
                    <Text fontSize="xs" color="fg.muted">
                      Written by {bid.ai.model}
                      {bid.ai.inputTokens != null || bid.ai.outputTokens != null ? `, ${bid.ai.inputTokens ?? 0} tokens in, ${bid.ai.outputTokens ?? 0} out` : ""}
                    </Text>
                  ) : null}
                  {bid.kind === "basic" && bid.source !== "external" && bid.templateIds.length > 0 ? (
                    <Text fontSize="xs" color="fg.muted">
                      Built from {bid.templateIds.length} {bid.templateIds.length === 1 ? "template" : "templates"}
                    </Text>
                  ) : null}
                  {bid.aiFallback ? (
                    <Text fontSize="xs" color="orange.fg">
                      AI was tried first. {fallbackReason(bid.aiFallback)}
                    </Text>
                  ) : null}
                </Stack>
              ),
            },
            {
              label: "Price set by",
              value: price ? (
                <Stack gap={0.5}>
                  <Text>{price.label}</Text>
                  <Text fontSize="xs" color="fg.muted">
                    {price.explain}
                  </Text>
                </Stack>
              ) : (
                <Text color="fg.muted">{bid.source === "external" ? "Chosen on Freelancer" : "Not recorded for this bid"}</Text>
              ),
            },
            { label: "Written around", value: bid.skill ? bid.skill.name : <Text color="fg.muted">{bid.source === "external" ? "Not applicable" : "Not recorded"}</Text> },
            { label: "Freelancer profile", value: bid.profile ? bid.profile.name : <Text color="fg.muted">None, so Freelancer's default applied</Text> },
          ]}
        />
      </Section>

      <Section title="Proposal" testId="bid-section-proposal">
        <Stack gap={2}>
          <Box bg="bg.subtle" borderWidth="1px" borderColor="border" rounded="md" p={3.5} maxH="320px" overflowY="auto">
            <Text fontSize="sm" whiteSpace="pre-wrap" lineHeight="1.65" data-testid="bid-text">
              {bid.text}
            </Text>
          </Box>
          <HStack justify="space-between">
            <Text fontSize="xs" color="fg.muted" className="tabular-nums">
              {words} {words === 1 ? "word" : "words"}
            </Text>
            <Button size="xs" variant="outline" onClick={() => void copy()}>
              <LuCopy size={13} />
              Copy
            </Button>
          </HStack>
        </Stack>
      </Section>

      {bid.attempts.length > 0 ? (
        <Section title="Sending history" testId="bid-section-attempts">
          <Attempts attempts={bid.attempts} />
        </Section>
      ) : null}

      <Section title="Project and client" testId="bid-section-project">
        <Facts
          items={[
            { label: "Type", value: isHourly(bid) ? "Hourly" : "Fixed price" },
            { label: "Budget", value: budgetRange(bid) },
            { label: "Average bid then", value: bid.avgBidAtBid != null ? `${money(bid.avgBidAtBid, bid.currency)}${bid.bidCountAtBid != null ? ` across ${bid.bidCountAtBid} bids` : ""}` : "Not recorded" },
            {
              label: "Skills",
              value: bid.skills?.length ? (
                <Flex gap={1} flexWrap="wrap">
                  {bid.skills.map((s) => (
                    <Badge key={s.id} size="sm" variant="outline" colorPalette={bid.skill?.id === s.id ? "brand" : "gray"}>
                      {s.name}
                    </Badge>
                  ))}
                </Flex>
              ) : (
                "Not recorded"
              ),
            },
            { label: "Client", value: client ? [client.city, client.country].filter(Boolean).join(", ") || "Location not given" : "Not recorded" },
            { label: "Client rating", value: client ? (client.rating != null ? `${client.rating.toFixed(2)} out of 5` : "Not rated yet") : "Not recorded" },
            { label: "Client reviews", value: client ? (client.reviewCount != null ? String(client.reviewCount) : "Not given") : "Not recorded" },
          ]}
        />
        {bid.summary ? (
          <Text fontSize="xs" color="fg.muted" mt={3}>
            {bid.summary}
          </Text>
        ) : null}
      </Section>
    </Stack>
  );
}

/** Loads one bid and shows it. Rendered with the bid's id as its key, so a different bid starts from nothing instead of resetting state. */
function Loaded({ accountId, bidId, onClose }: { accountId: number; bidId: number; onClose: () => void }) {
  const [bid, setBid] = useState<BidDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api<BidDetail>(`/accounts/${accountId}/bids/${bidId}`)
      .then(({ data }) => {
        if (current) setBid(data);
      })
      .catch((e: unknown) => {
        if (current) setFailed(e instanceof ApiError ? e.message : "Could not load this bid.");
      });
    return () => {
      current = false;
    };
  }, [accountId, bidId]);

  return (
    <>
      <Drawer.Header borderBottomWidth="1px" borderColor="border.muted" alignItems="flex-start" gap={3}>
        <Stack gap={2} minW={0} flex="1">
          {bid ? (
            <>
              <HStack gap={2} flexWrap="wrap">
                <BidStateBadge state={bid.state} size="md" />
                <Text fontSize="xs" color="fg.muted">
                  {modeOf(bid.source).label}
                </Text>
              </HStack>
              <Drawer.Title fontSize="md" fontWeight="semibold" lineHeight="1.35">
                <ChakraLink href={projectHref(bid)} target="_blank" rel="noreferrer" color="fg" _hover={{ color: "brand.fg", textDecoration: "underline" }}>
                  {bid.title}
                  <LuExternalLink size={13} aria-hidden="true" style={{ display: "inline", marginLeft: 6 }} />
                </ChakraLink>
              </Drawer.Title>
            </>
          ) : (
            <Drawer.Title fontSize="md" fontWeight="semibold">
              Bid detail
            </Drawer.Title>
          )}
        </Stack>
        <Drawer.CloseTrigger asChild>
          <CloseButton size="sm" aria-label="Close" />
        </Drawer.CloseTrigger>
      </Drawer.Header>
      <Drawer.Body py={5}>
        {failed ? (
          <Alert.Root status="error">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Could not load this bid</Alert.Title>
              <Alert.Description>{failed}</Alert.Description>
            </Alert.Content>
          </Alert.Root>
        ) : bid ? (
          <Body bid={bid} />
        ) : (
          <Stack gap={4} aria-busy="true">
            <Skeleton h="64px" />
            <Skeleton h="180px" />
            <Skeleton h="220px" />
          </Stack>
        )}
      </Drawer.Body>
      <Drawer.Footer borderTopWidth="1px" borderColor="border.muted">
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </Drawer.Footer>
    </>
  );
}

interface Props {
  accountId: number;
  /** The bid to show; null keeps the drawer closed. */
  bidId: number | null;
  onClose: () => void;
}

/** One bid in full, in a drawer beside the list so the person keeps their place in it. */
export function BidDrawer({ accountId, bidId, onClose }: Props) {
  return (
    <Drawer.Root open={bidId != null} placement="end" size="lg" onOpenChange={(e) => !e.open && onClose()}>
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content aria-label="Bid detail" overscrollBehavior="contain">
            {bidId != null ? <Loaded key={bidId} accountId={accountId} bidId={bidId} onClose={onClose} /> : null}
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}
