import { Badge, Box, Button, Flex, HStack, Link as ChakraLink, Stack, Table, Text } from "@chakra-ui/react";
import { LuExternalLink } from "react-icons/lu";
import type { BidRow } from "@/api/types";
import { BidStateBadge } from "./BidStateBadge";
import { bidTime, formatDiff, formatWhen, isHourly, modeOf, money, PRICE_SOURCE_META, periodText, projectHref, proposalKind } from "./bidMeta";

const MAX_SKILLS = 3;

/** The sentence under the state: why it failed, or what became of it. Nothing for a bid that simply stands. */
function Outcome({ b }: { b: BidRow }) {
  switch (b.state) {
    case "failed":
      return (
        <Text fontSize="xs" color="red.fg" lineClamp={3} data-testid="bid-reason">
          {b.reason ?? (b.errorCode ? `Code ${b.errorCode}` : "No reason was recorded.")}
        </Text>
      );
    case "vanished":
      return (
        <Text fontSize="xs" color="fg.muted">
          No longer on Freelancer since {b.vanishedAt ? formatWhen(b.vanishedAt) : "a recent check"}. Its project was probably deleted.
        </Text>
      );
    case "withdrawn":
      return (
        <Text fontSize="xs" color="fg.muted">
          Retracted{b.withdrawnAt ? `, seen ${formatWhen(b.withdrawnAt)}` : ""}.
        </Text>
      );
    case "simulated":
      return (
        <Text fontSize="xs" color="fg.muted">
          Not sent: live bidding was off.
        </Text>
      );
    case "pending":
      return (
        <Text fontSize="xs" color="fg.muted">
          Being sent.
        </Text>
      );
    default:
      return b.freelancerBidId ? (
        <Text fontSize="xs" color="fg.muted" className="tabular-nums">
          Bid #{b.freelancerBidId}
        </Text>
      ) : null;
  }
}

/** Newest first, as the server returns it. The table does not re-sort: with more pages to load, a client-side sort would only order part of the list. */
export function MyBidsTable({ rows, onViewBid }: { rows: BidRow[]; onViewBid: (id: number) => void }) {
  return (
    <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs" maxW="full">
      <Table.Root size="md" interactive whiteSpace="normal">
        <Table.Header bg="bg.subtle">
          <Table.Row>
            <Table.ColumnHeader minW="130px">Bid time</Table.ColumnHeader>
            <Table.ColumnHeader minW="260px">Project</Table.ColumnHeader>
            <Table.ColumnHeader minW="210px">Result</Table.ColumnHeader>
            <Table.ColumnHeader minW="170px">Bid</Table.ColumnHeader>
            <Table.ColumnHeader minW="190px">How it was made</Table.ColumnHeader>
            <Table.ColumnHeader minW="100px" aria-label="Open the bid" />
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((b) => {
            const mode = modeOf(b.source);
            const kind = proposalKind(b);
            const skills = b.skills ?? [];
            return (
              <Table.Row key={b.id} data-testid="bid-row" data-state={b.state} _hover={{ bg: "bg.subtle" }} cursor="pointer" onClick={() => onViewBid(b.id)}>
                <Table.Cell verticalAlign="top" className="tabular-nums">
                  <Stack gap={0.5}>
                    <Text fontSize="sm" fontWeight="medium">
                      {formatWhen(bidTime(b))}
                    </Text>
                    <Text fontSize="xs" color="fg.muted">
                      {b.secondsAfterPosting == null ? "" : `${formatDiff(b.secondsAfterPosting)} after posting`}
                    </Text>
                  </Stack>
                </Table.Cell>

                <Table.Cell verticalAlign="top" maxW="360px">
                  <Stack gap={1.5}>
                    <HStack gap={2} align="flex-start">
                      <Badge size="sm" variant="subtle" colorPalette={isHourly(b) ? "orange" : "brand"} flexShrink={0} mt="2px">
                        {isHourly(b) ? "Hourly" : "Fixed"}
                      </Badge>
                      <ChakraLink
                        href={projectHref(b)}
                        target="_blank"
                        rel="noreferrer"
                        fontSize="sm"
                        fontWeight="semibold"
                        color="fg"
                        onClick={(e) => e.stopPropagation()}
                        _hover={{ color: "brand.fg", textDecoration: "underline" }}
                      >
                        {b.title}
                        <LuExternalLink size={12} aria-hidden="true" style={{ display: "inline", marginLeft: 6 }} />
                      </ChakraLink>
                    </HStack>
                    <Flex gap={1} flexWrap="wrap" align="center">
                      {skills.slice(0, MAX_SKILLS).map((s) => (
                        <Badge key={s.id} size="sm" variant="outline" colorPalette={b.skill?.id === s.id ? "brand" : "gray"} title={b.skill?.id === s.id ? "The skill the proposal is written around" : undefined}>
                          {s.name}
                        </Badge>
                      ))}
                      {skills.length > MAX_SKILLS ? (
                        <Text fontSize="xs" color="fg.muted">
                          +{skills.length - MAX_SKILLS}
                        </Text>
                      ) : null}
                      {b.client?.country ? (
                        <Text fontSize="xs" color="fg.muted" ms={1} title={[b.client.city, b.client.country].filter(Boolean).join(", ")}>
                          {b.client.country}
                        </Text>
                      ) : null}
                    </Flex>
                  </Stack>
                </Table.Cell>

                <Table.Cell verticalAlign="top" maxW="300px">
                  <Stack gap={1.5} align="flex-start">
                    <BidStateBadge state={b.state} />
                    <Box maxW="280px">
                      <Outcome b={b} />
                    </Box>
                  </Stack>
                </Table.Cell>

                <Table.Cell verticalAlign="top" className="tabular-nums">
                  <Stack gap={0.5}>
                    <Text fontSize="sm" fontWeight="semibold">
                      {money(b.amount, b.currency)}
                    </Text>
                    <Text fontSize="xs" color="fg.muted">
                      {periodText(b)}
                      {b.avgBidAtBid != null ? ` · average ${money(b.avgBidAtBid)}` : ""}
                      {b.bidCountAtBid != null ? ` of ${b.bidCountAtBid}` : ""}
                    </Text>
                  </Stack>
                </Table.Cell>

                <Table.Cell verticalAlign="top">
                  <Stack gap={1.5}>
                    <Flex gap={1} flexWrap="wrap">
                      <Badge size="sm" variant="outline" colorPalette="gray">
                        {mode.label}
                      </Badge>
                      <Badge size="sm" variant="subtle" colorPalette={kind.palette}>
                        {kind.label}
                      </Badge>
                      {b.sealed ? (
                        <Badge size="sm" variant="subtle" colorPalette="purple" title="Sent as a sealed bid. This records what was asked for; Freelancer decides whether it was sealed.">
                          Sealed
                        </Badge>
                      ) : null}
                    </Flex>
                    {b.profile || b.priceSource ? (
                      <Text fontSize="xs" color="fg.muted" lineClamp={2}>
                        {b.profile ? `Profile: ${b.profile.name}` : ""}
                        {b.profile && b.priceSource ? " · " : ""}
                        {b.priceSource ? `Price: ${PRICE_SOURCE_META[b.priceSource].label}` : ""}
                      </Text>
                    ) : null}
                  </Stack>
                </Table.Cell>

                <Table.Cell verticalAlign="top">
                  <Button
                    size="xs"
                    variant="outline"
                    colorPalette="brand"
                    onClick={(e) => {
                      e.stopPropagation();
                      onViewBid(b.id);
                    }}
                  >
                    View bid
                  </Button>
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table.Root>
    </Table.ScrollArea>
  );
}
