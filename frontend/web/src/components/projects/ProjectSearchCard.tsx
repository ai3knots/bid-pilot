import {
  Badge,
  Box,
  Button,
  Card,
  Flex,
  Grid,
  HStack,
  Link as ChakraLink,
  Separator,
  SimpleGrid,
  Stack,
  Tag,
  Text,
  Textarea,
  Wrap,
} from "@chakra-ui/react";
import { LuExternalLink, LuFileSearch, LuShuffle } from "react-icons/lu";
import type { FeedProject } from "@/api/types";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { UnitNumberInput } from "@/components/ui/number-input";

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
  onSignNda,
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
  /** For a project that asks for an NDA: opens the form that signs it and bids. */
  onSignNda: (skillId?: number) => void;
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
    <Card.Root
      data-testid="feed-card"
      variant="outline"
      bg="bg.panel"
      borderColor="border"
      rounded="md"
      shadow="xs"
    >
      <Card.Body p={{ base: 4, md: 5 }}>
        <Grid
          templateColumns={{ base: "1fr", lg: "minmax(0, 1fr) 180px 195px" }}
          gap={{ base: 4, lg: 5 }}
          alignItems="stretch"
        >
          <Stack gap={3} minW="0">
            <HStack align="center" gap={2.5} flexWrap="wrap">
              <Badge
                size="sm"
                variant="subtle"
                colorPalette={isHourly ? "orange" : "brand"}
              >
                {isHourly ? "Hourly" : "Fixed"}
              </Badge>
              {p.link ? (
                <ChakraLink
                  href={p.link}
                  target="_blank"
                  rel="noreferrer"
                  fontSize="md"
                  fontWeight="semibold"
                  color="fg"
                  display="inline-flex"
                  alignItems="center"
                  gap={1.5}
                  _hover={{ color: "brand.fg", textDecoration: "underline" }}
                >
                  {p.title}
                  <LuExternalLink size={14} aria-hidden="true" />
                </ChakraLink>
              ) : (
                <Text fontSize="md" fontWeight="semibold" color="fg">
                  {p.title}
                </Text>
              )}
            </HStack>

            {p.description ? (
              <Text fontSize="sm" color="fg.muted" lineClamp={3}>
                {p.description}
              </Text>
            ) : null}

            <HStack gap={3} flexWrap="wrap" fontSize="xs" color="fg.muted" align="center">
              <Text>{relativeAge(p.postedAt)}</Text>
              <Text className="tabular-nums">ID {p.freelancerProjectId}</Text>
              <Text>{locationOf(p)}</Text>
              {p.decision ? (
                <Badge
                  size="sm"
                  variant="subtle"
                  colorPalette={p.decision === "would_bid" ? "green" : "gray"}
                  textTransform="capitalize"
                >
                  {p.decision.replace("_", " ")}
                </Badge>
              ) : null}
              {onViewReport ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  colorPalette="brand"
                  onClick={onViewReport}
                >
                  <LuFileSearch size={13} aria-hidden="true" />
                  View Report
                </Button>
              ) : null}
            </HStack>

            <Wrap gap={1.5}>
              {(p.skills ?? []).slice(0, 8).map((s) => {
                const isExcluded = excludedSkillIds?.has(s.id) ?? false;
                const isIncluded = includedSkillIds?.has(s.id) ?? false;
                if (isExcluded) {
                  return (
                    <Tag.Root
                      key={s.id}
                      size="md"
                      variant="subtle"
                      colorPalette="red"
                      title="Excluded skill"
                    >
                      <Tag.Label>{s.name}</Tag.Label>
                    </Tag.Root>
                  );
                }
                if (isIncluded) {
                  return (
                    <Button
                      key={s.id}
                      type="button"
                      size="xs"
                      variant="subtle"
                      colorPalette="brand"
                      disabled={Boolean(p.myBid) || busy}
                      title={`Bid using ${s.name}`}
                      onClick={() => (listing?.nda ? onSignNda(s.id) : onPlaceSkill(s.id))}
                    >
                      {s.name}
                    </Button>
                  );
                }
                return (
                  <Tag.Root key={s.id} size="md" variant="subtle" colorPalette="gray">
                    <Tag.Label>{s.name}</Tag.Label>
                  </Tag.Root>
                );
              })}
            </Wrap>

            {badges.length > 0 ? (
              <Wrap gap={1.5}>
                {badges.map((b) => (
                  <Badge key={b} size="sm" variant="outline" colorPalette="gray">
                    {b}
                  </Badge>
                ))}
              </Wrap>
            ) : null}
          </Stack>

          <Stack
            gap={2}
            fontSize="xs"
            borderTopWidth={{ base: "1px", lg: 0 }}
            borderLeftWidth={{ base: 0, lg: "1px" }}
            borderColor="border.muted"
            pt={{ base: 3, lg: 0 }}
            pl={{ base: 0, lg: 4 }}
          >
            <Text fontSize="sm" color="fg" className="tabular-nums">
              <Text as="strong" fontWeight="semibold">
                {p.bidCount}
              </Text>{" "}
              bids
            </Text>
            <Badge
              size="sm"
              variant="subtle"
              w="fit-content"
              colorPalette={rated ? "green" : "red"}
              className="tabular-nums"
            >
              {stars} ★ · {reviews} review{reviews === 1 ? "" : "s"}
            </Badge>
            {p.myBid ? (
              <Badge size="sm" variant="subtle" colorPalette="green" w="fit-content">
                Your bid: {p.myBid.status}
              </Badge>
            ) : (
              <Text fontSize="xs" color="fg.muted">
                No bid yet
              </Text>
            )}
          </Stack>

          <Stack
            gap={2.5}
            align={{ base: "stretch", lg: "flex-end" }}
            borderTopWidth={{ base: "1px", lg: 0 }}
            borderLeftWidth={{ base: 0, lg: "1px" }}
            borderColor="border.muted"
            pt={{ base: 3, lg: 0 }}
            pl={{ base: 0, lg: 4 }}
          >
            <Box textAlign={{ base: "left", lg: "right" }} w="full">
              <Text fontSize="md" fontWeight="bold" color="fg" className="tabular-nums">
                {budgetLabel(p)}
              </Text>
              <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                Avg {p.bidAvg != null ? money(p.bidAvg, p.currency) : "—"}
                {p.suggested ? ` · suggest ${p.suggested.amount}` : ""}
              </Text>
            </Box>
            <Flex direction={{ base: "row", lg: "column" }} gap={2} flexWrap="wrap" w="full">
              <Button
                size="sm"
                colorPalette="brand"
                disabled={Boolean(p.myBid)}
                loading={busy}
                onClick={() => (listing?.nda ? onSignNda() : onPlace())}
                flex={{ base: "1", lg: "unset" }}
              >
                {listing?.nda ? "Sign NDA and bid" : "Bid Now"}
              </Button>
              {listing?.nda ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  loading={busy}
                  onClick={() => onPreview()}
                  flex={{ base: "1", lg: "unset" }}
                >
                  Preview
                </Button>
              )}
              {p.link ? (
                <Button asChild size="xs" variant="ghost" colorPalette="gray">
                  <ChakraLink href={p.link} target="_blank" rel="noreferrer">
                    Open on Freelancer
                    <LuExternalLink size={12} aria-hidden="true" />
                  </ChakraLink>
                </Button>
              ) : null}
            </Flex>
          </Stack>
        </Grid>

        {preview?.projectId === p.id ? (
          <Box
            mt={4}
            pt={4}
            borderTopWidth="1px"
            borderColor="border.muted"
            role="dialog"
            aria-label="Customize bid"
          >
            <Stack gap={3}>
              <HStack gap={2.5} flexWrap="wrap" align="flex-end">
                <Field label="Skill" w={{ base: "full", sm: "240px" }}>
                  <AppNativeSelect
                    aria-label="Generate for skill"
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
                  </AppNativeSelect>
                </Field>
                <Button size="sm" variant="outline" loading={busy} onClick={() => onPreview(preview.skillId)}>
                  <LuShuffle size={14} />
                  Generate Random Bid
                </Button>
              </HStack>

              <SimpleGrid columns={{ base: 1, sm: 2 }} gap={3} maxW="420px">
                <Field label={`Amount (${p.currency})`}>
                  <UnitNumberInput
                    aria-label="Bid amount"
                    value={preview.amount}
                    min={0}
                    unit={p.currency}
                    onValueChange={(v) => onPreviewChange({ ...preview, amount: v ?? 0 })}
                  />
                </Field>
                <Field label={`Period (${isHourly ? "hr/week" : "days"})`}>
                  <UnitNumberInput
                    aria-label="Bid period"
                    value={preview.periodDays}
                    min={1}
                    unit={isHourly ? "hr/wk" : "days"}
                    onValueChange={(v) => onPreviewChange({ ...preview, periodDays: v ?? 1 })}
                  />
                </Field>
              </SimpleGrid>

              <Field label="Proposal">
                <Textarea
                  aria-label="Proposal text"
                  value={preview.text}
                  onChange={(e) => onPreviewChange({ ...preview, text: e.target.value })}
                  rows={8}
                  bg="bg.panel"
                />
              </Field>
              <Separator />
              <Flex justify="flex-end">
                <Button size="sm" colorPalette="brand" loading={busy} onClick={onPlaceCustom}>
                  Place customized bid
                </Button>
              </Flex>
            </Stack>
          </Box>
        ) : null}
      </Card.Body>
    </Card.Root>
  );
}
