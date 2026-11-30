import { Box, Button, Flex, HStack, IconButton, Input, SegmentGroup } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { LuSearch, LuX } from "react-icons/lu";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { STATE_META, STATE_ORDER } from "./bidMeta";
import { type BidFilterValue, type ModeChoice, type Preset, rangeFor, rangeProblem } from "./bidFilterState";
import type { StatusChoice } from "./bidSummaryTypes";

interface Props {
  value: BidFilterValue;
  zone: string;
  onChange: (patch: Partial<BidFilterValue>) => void;
  onClear: () => void;
  /** True when anything differs from the starting view, so "Clear filters" is only offered when it would do something. */
  dirty: boolean;
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "custom", label: "Custom" },
];

const MODES: { value: ModeChoice; label: string }[] = [
  { value: "all", label: "All" },
  { value: "auto", label: "Autobid" },
  { value: "manual", label: "Manual" },
  { value: "external", label: "Freelancer" },
];

const SEARCH_DELAY_MS = 300;

export function BidFilters({ value, zone, onChange, onClear, dirty }: Props) {
  const [draft, setDraft] = useState(value.q);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const problem = rangeProblem(value.from, value.to);

  // Follow the value when it is changed from outside (Clear filters), without fighting the person who is typing.
  useEffect(() => {
    setDraft(value.q);
  }, [value.q]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const type = (text: string) => {
    setDraft(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onChange({ q: text.trim() }), SEARCH_DELAY_MS);
  };
  const clearSearch = () => {
    clearTimeout(timer.current);
    setDraft("");
    onChange({ q: "" });
  };

  return (
    <Box bg="bg.panel" borderWidth="1px" borderColor="border" rounded="md" shadow="xs" p={4} data-testid="bid-filters">
      <Flex gap={4} flexWrap="wrap" align="flex-end">
        <Field label="Dates" w="auto" maxW="full">
          <SegmentGroup.Root
            size="sm"
            value={value.preset}
            aria-label="Date range"
            onValueChange={(d) => {
              const next = d.value as Preset;
              onChange(next === "custom" ? { preset: "custom" } : { preset: next, ...rangeFor(next, zone) });
            }}
          >
            <SegmentGroup.Indicator />
            {PRESETS.map((p) => (
              <SegmentGroup.Item key={p.value} value={p.value}>
                <SegmentGroup.ItemText>{p.label}</SegmentGroup.ItemText>
                <SegmentGroup.ItemHiddenInput />
              </SegmentGroup.Item>
            ))}
          </SegmentGroup.Root>
        </Field>

        <HStack gap={2} align="flex-start">
          <Field label="From" w="auto" invalid={Boolean(problem)}>
            <Input aria-label="Bids from date" type="date" size="sm" w="auto" value={value.from} onChange={(e) => onChange({ preset: "custom", from: e.target.value })} bg="bg.panel" />
          </Field>
          <Field label="To" w="auto" invalid={Boolean(problem)} errorText={problem}>
            <Input aria-label="Bids to date" type="date" size="sm" w="auto" value={value.to} onChange={(e) => onChange({ preset: "custom", to: e.target.value })} bg="bg.panel" />
          </Field>
        </HStack>

        <Box flexBasis="100%" h={0} display={{ base: "none", xl: "block" }} />
        <Field label="Result" w="auto">
          <AppNativeSelect aria-label="Filter by result" value={value.status} onChange={(e) => onChange({ status: e.target.value as StatusChoice })}>
            <option value="all">All results</option>
            {STATE_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATE_META[s].label}
              </option>
            ))}
          </AppNativeSelect>
        </Field>

        <Field label="Made by" w="auto" maxW="full">
          <SegmentGroup.Root size="sm" value={value.mode} aria-label="Who made the bid" onValueChange={(d) => onChange({ mode: d.value as ModeChoice })}>
            <SegmentGroup.Indicator />
            {MODES.map((m) => (
              <SegmentGroup.Item key={m.value} value={m.value}>
                <SegmentGroup.ItemText>{m.label}</SegmentGroup.ItemText>
                <SegmentGroup.ItemHiddenInput />
              </SegmentGroup.Item>
            ))}
          </SegmentGroup.Root>
        </Field>

        <Field label="Search" flex="1" minW="200px" maxW={{ md: "320px" }}>
          <Box position="relative" w="full">
            <Box position="absolute" left={2.5} top="50%" transform="translateY(-50%)" color="fg.muted" pointerEvents="none" zIndex={1}>
              <LuSearch size={14} aria-hidden="true" />
            </Box>
            <Input aria-label="Search bids" size="sm" ps={8} pe={8} placeholder="Project title or number" value={draft} onChange={(e) => type(e.target.value)} bg="bg.panel" maxLength={100} />
            {draft ? (
              <IconButton aria-label="Clear search" size="2xs" variant="ghost" position="absolute" right={1.5} top="50%" transform="translateY(-50%)" onClick={clearSearch}>
                <LuX />
              </IconButton>
            ) : null}
          </Box>
        </Field>

        {dirty ? (
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear filters
          </Button>
        ) : null}
      </Flex>
    </Box>
  );
}
