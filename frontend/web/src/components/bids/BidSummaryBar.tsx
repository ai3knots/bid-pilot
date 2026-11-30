import { Box, chakra, HStack, SimpleGrid, Skeleton, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import type { BidSummary } from "@/api/types";
import { money } from "./bidMeta";
import type { StatusChoice } from "./bidSummaryTypes";


interface Props {
  summary: BidSummary | null;
  loading: boolean;
  status: StatusChoice;
  onStatus: (s: StatusChoice) => void;
}

const Pressable = chakra("button");

const FOCUS = { outline: "2px solid", outlineColor: "brand.focusRing", outlineOffset: "2px" } as const;

/** One figure. When it stands for a state it is a button that shows just those bids, and says so with `aria-pressed`. */
function Figure({ label, value, note, accent, active, onPress, loading, testId }: { label: string; value: ReactNode; note?: ReactNode; accent: string; active?: boolean; onPress?: () => void; loading: boolean; testId: string }) {
  const body = (
    <>
      <Text fontSize="xs" fontWeight="semibold" color="fg.muted" textAlign="left">
        {label}
      </Text>
      {loading ? (
        <Skeleton h="28px" w="64px" mt={1} />
      ) : (
        <Text fontSize={{ base: "xl", md: "2xl" }} fontWeight="bold" lineHeight="1.2" className="tabular-nums" textAlign="left" data-testid={`${testId}-value`}>
          {value}
        </Text>
      )}
      <Text fontSize="xs" color="fg.muted" minH="1.25em" textAlign="left">
        {note}
      </Text>
    </>
  );
  const shared = {
    bg: active ? "brand.subtle" : "bg.panel",
    borderWidth: "1px",
    borderColor: active ? "brand.solid" : "border",
    borderLeftWidth: "4px",
    borderLeftColor: accent,
    rounded: "md",
    px: 3.5,
    py: 3,
    display: "block",
    w: "full",
    shadow: "xs",
  } as const;
  return onPress ? (
    <Pressable type="button" {...shared} onClick={onPress} aria-pressed={active} data-testid={testId} cursor="pointer" _hover={{ bg: active ? "brand.subtle" : "bg.subtle" }} _focusVisible={FOCUS}>
      {body}
    </Pressable>
  ) : (
    <Box {...shared} data-testid={testId}>
      {body}
    </Box>
  );
}

/**
 * The figures above the history. They follow the dates, who made the bid and the search, and each state's figure is what choosing
 * it would list, so a number and the table under it can never disagree.
 */
export function BidSummaryBar({ summary, loading, status, onStatus }: Props) {
  const states = summary?.states;
  const none = summary == null;
  const toggle = (s: StatusChoice) => onStatus(status === s ? "all" : s);
  const lost = (states?.vanished ?? 0) + (states?.withdrawn ?? 0);
  const first = summary?.averages[0];
  const others = (summary?.averages.length ?? 0) - 1;

  return (
    <Box data-testid="bids-stats">
      <SimpleGrid columns={{ base: 2, md: 3, xl: 5 }} gap={3}>
        <Figure testId="kpi-total" label="All bids" value={summary?.total ?? 0} note={status === "all" ? "Every state" : "Show all"} accent="gray.400" active={status === "all"} onPress={() => onStatus("all")} loading={loading && none} />
        <Figure
          testId="kpi-placed"
          label="Placed"
          value={states?.placed ?? 0}
          note={states && states.simulated > 0 ? `+ ${states.simulated} simulated` : "Accepted by Freelancer"}
          accent="green.500"
          active={status === "placed"}
          onPress={() => toggle("placed")}
          loading={loading && none}
        />
        <Box data-testid="kpi-lost" bg={status === "vanished" || status === "withdrawn" ? "brand.subtle" : "bg.panel"} borderWidth="1px" borderColor={status === "vanished" || status === "withdrawn" ? "brand.solid" : "border"} borderLeftWidth="4px" borderLeftColor="orange.500" rounded="md" px={3.5} py={3} shadow="xs">
          <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
            Vanished / withdrawn
          </Text>
          {loading && none ? (
            <Skeleton h="28px" w="64px" mt={1} />
          ) : (
            <Text fontSize={{ base: "xl", md: "2xl" }} fontWeight="bold" lineHeight="1.2" className="tabular-nums" data-testid="kpi-lost-value">
              {lost}
            </Text>
          )}
          <HStack gap={3} minH="1.25em" flexWrap="wrap">
            {(["vanished", "withdrawn"] as const).map((s) => (
              <Pressable
                key={s}
                type="button"
                fontSize="xs"
                whiteSpace="nowrap"
                color={status === s ? "brand.fg" : "fg.muted"}
                fontWeight={status === s ? "semibold" : "normal"}
                textDecoration="underline"
                textDecorationStyle="dotted"
                textUnderlineOffset="3px"
                aria-pressed={status === s}
                onClick={() => toggle(s)}
                _hover={{ color: "brand.fg" }}
                _focusVisible={FOCUS}
              >
                {states?.[s] ?? 0} {s}
              </Pressable>
            ))}
          </HStack>
        </Box>
        <Figure testId="kpi-failed" label="Failed" value={states?.failed ?? 0} note={states && states.pending > 0 ? `${states.pending} still sending` : "Did not go out"} accent="red.500" active={status === "failed"} onPress={() => toggle("failed")} loading={loading && none} />
        <Figure
          testId="kpi-average"
          label="Average bid"
          value={first ? money(first.average, first.currency) : "—"}
          note={first ? `${first.count} ${first.count === 1 ? "bid" : "bids"}${others > 0 ? ` · ${others} other ${others === 1 ? "currency" : "currencies"}` : ""}` : "No bids sent"}
          accent="brand.solid"
          loading={loading && none}
        />
      </SimpleGrid>
      {summary && summary.sent.count > 0 ? (
        <Text fontSize="xs" color="fg.muted" mt={2} data-testid="kpi-sent">
          Of the {summary.sent.count} bids sent: {summary.sent.ai} written by AI, {summary.sent.template} from templates, {summary.sent.external} placed on Freelancer by hand
          {summary.sent.sealed > 0 ? `, ${summary.sent.sealed} sealed` : ""}.
        </Text>
      ) : null}
    </Box>
  );
}
