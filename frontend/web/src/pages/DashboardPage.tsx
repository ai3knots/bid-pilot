import {
  Badge,
  Box,
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  Link as ChakraLink,
  Progress,
  SimpleGrid,
  Stack,
  Stat,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuCheck, LuCircle, LuExternalLink, LuInbox, LuRefreshCw } from "react-icons/lu";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, API_BASE, ApiError } from "@/api/client";
import type { BidRow } from "@/api/types";
import { MyBidsTable } from "@/components/bids/MyBidsTable";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function DashboardPage() {
  const { accountId, setup, account } = useAccount();
  const [from, setFrom] = useState(isoDaysAgo(6));
  const [to, setTo] = useState(isoDaysAgo(0));
  const [rows, setRows] = useState<BidRow[]>([]);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<{ id: number; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<{ totals: { count: number; ai: number; basic: number; external: number } } | null>(null);
  const [allowance, setAllowance] = useState<{ used: number; limit: number | null; remaining: number | null } | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const range = `from=${from}&to=${to}&tz=UTC`;
      const [list, st, all] = await Promise.all([
        api<BidRow[]>(`/accounts/${accountId}/bids?limit=50&${range}`),
        api<{ totals: { count: number; ai: number; basic: number; external: number } }>(`/accounts/${accountId}/bids/stats?${range}`),
        api<{ used: number; limit: number | null; remaining: number | null }>(`/accounts/${accountId}/bids/allowance`).catch(() => ({
          data: null,
        })),
      ]);
      setRows(list.data);
      setTotal(Number(list.meta.total ?? list.data.length));
      setStats(st.data);
      setAllowance(all.data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed to load bids", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: number) => {
    if (accountId == null) return;
    if (detail?.id === id) {
      setDetail(null);
      return;
    }
    try {
      const { data } = await api<{ text: string }>(`/accounts/${accountId}/bids/${id}`);
      setDetail({ id, text: data.text });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not load bid", type: "error" });
    }
  };

  if (accountId == null) {
    return (
      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Body p={6}>
          <EmptyState.Root py={4}>
            <EmptyState.Content>
              <EmptyState.Title fontSize="md">Connect a Freelancer account</EmptyState.Title>
              <EmptyState.Description fontSize="sm">
                Add your Freelancer API token to view live bids, allowance, and matched projects.
              </EmptyState.Description>
              <Button asChild size="sm" colorPalette="brand">
                <Link to="/settings/account">Connect account</Link>
              </Button>
            </EmptyState.Content>
          </EmptyState.Root>
        </Card.Body>
      </Card.Root>
    );
  }

  const allowancePct =
    allowance && allowance.limit && allowance.limit > 0
      ? Math.min(100, Math.round((allowance.used / allowance.limit) * 100))
      : 0;

  const checklistSteps = setup
    ? [
        {
          done: Boolean(account),
          label: "1. Connect Freelancer account & verify token",
          links: [{ to: "/settings/account", label: "Account & Security" }],
        },
        {
          done: setup.includedSkills > 0,
          label: `2. Sync & select included/excluded skills (${setup.includedSkills} included)`,
          links: [{ to: "/settings/skills", label: "Skills" }],
        },
        {
          done: setup.withoutTemplate.count === 0 && setup.includedSkills > 0,
          label: "3. Create standard templates covering active skills",
          links: [{ to: "/settings/templates", label: "Templates" }],
        },
        {
          done: setup.withoutAiTemplate.count === 0 && setup.includedSkills > 0,
          label: "4. Create AI templates for personalized bids",
          links: [{ to: "/settings/ai-templates", label: "AI Templates" }],
        },
        {
          done: true,
          label: "5. Review project filters, bid price & delivery period",
          links: [
            { to: "/settings/client", label: "Client Filters" },
            { to: "/settings/bid-price", label: "Bid Price" },
            { to: "/settings/period", label: "Project Period" },
          ],
        },
        {
          done: Boolean(account?.autobidEnabled),
          label: "6. Enable autobidding or scheduled sessions",
          links: [{ to: "/settings/autobid", label: "Autobidding" }],
        },
      ]
    : [];

  return (
    <Stack gap={5}>
      <PageHeader
        title="My Bids"
        description="Bids placed for the selected date range."
        actions={
          <HStack flexWrap="wrap" gap={2} align="flex-end">
            <Field label="From" w="auto">
              <Input
                aria-label="My bids from date"
                type="date"
                size="sm"
                w="auto"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Field label="To" w="auto">
              <Input
                aria-label="My bids to date"
                type="date"
                size="sm"
                w="auto"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Button size="sm" colorPalette="brand" loading={loading} onClick={() => void load()}>
              <LuRefreshCw size={14} />
              Refresh
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/bids">Bid History</Link>
            </Button>
          </HStack>
        }
      />

      <SimpleGrid columns={{ base: 1, md: 3 }} gap={3}>
        {stats ? (
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={4}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Bids in range
                </Stat.Label>
                <Stat.ValueText fontSize="xl" fontWeight="bold" className="tabular-nums">
                  {stats.totals.count}
                </Stat.ValueText>
                <Stat.HelpText fontSize="xs" color="fg.muted" className="tabular-nums">
                  AI {stats.totals.ai} · Template {stats.totals.basic} · Custom {stats.totals.external}
                </Stat.HelpText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
        ) : null}

        {allowance ? (
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={4}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Monthly allowance
                </Stat.Label>
                <Stat.ValueText fontSize="xl" fontWeight="bold" className="tabular-nums">
                  {allowance.used}
                  {allowance.limit != null ? ` / ${allowance.limit}` : ""}
                </Stat.ValueText>
                <Stat.HelpText fontSize="xs" color="fg.muted" className="tabular-nums">
                  {allowance.remaining != null ? `${allowance.remaining} remaining` : "Unlimited"}
                </Stat.HelpText>
              </Stat.Root>
              {allowance.limit != null && allowance.limit > 0 ? (
                <Progress.Root value={allowancePct} size="xs" colorPalette="brand" mt={2}>
                  <Progress.Track>
                    <Progress.Range />
                  </Progress.Track>
                </Progress.Root>
              ) : null}
            </Card.Body>
          </Card.Root>
        ) : null}

        {account ? (
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={4}>
              <Stat.Root>
                <Stat.Label fontSize="xs" color="fg.muted">
                  Active account
                </Stat.Label>
                <Stat.ValueText fontSize="lg" fontWeight="semibold" truncate>
                  {account.label}
                </Stat.ValueText>
                <HStack gap={1.5} mt={1.5} flexWrap="wrap">
                  <Badge size="sm" variant="subtle" colorPalette={account.status === "active" ? "green" : "orange"}>
                    {account.status}
                  </Badge>
                  <Badge size="sm" variant="subtle" colorPalette="brand">
                    {account.executionMode}
                  </Badge>
                  {account.autobidEnabled ? (
                    <Badge size="sm" variant="solid" colorPalette="brand">
                      autobid on
                    </Badge>
                  ) : null}
                </HStack>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
        ) : null}
      </SimpleGrid>

      {setup ? (
        <Card.Root
          variant="outline"
          bg={setup.ready ? "bg.panel" : "orange.50"}
          borderColor={setup.ready ? "border" : "orange.300"}
          shadow="xs"
        >
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor={setup.ready ? "border.muted" : "orange.200"}>
            <HStack justify="space-between" flexWrap="wrap" gap={2} w="full">
              <Text fontSize="sm" fontWeight="semibold" color="fg">
                Getting Started Checklist
              </Text>
              <Badge size="sm" variant="subtle" colorPalette={setup.ready ? "green" : "orange"}>
                {setup.ready
                  ? "Ready for assisted & automatic bidding"
                  : `${setup.withoutTemplate.count} skills need templates · ${setup.withoutAiTemplate.count} need AI templates`}
              </Badge>
            </HStack>
          </Card.Header>
          <Card.Body px={5} py={4}>
            <Stack gap={2.5} fontSize="sm">
              {checklistSteps.map((step) => (
                <HStack key={step.label} justify="space-between" flexWrap="wrap" gap={2}>
                  <HStack gap={2.5} color={step.done ? "fg" : "fg.muted"}>
                    <Box color={step.done ? "green.600" : "fg.subtle"} aria-hidden="true">
                      {step.done ? <LuCheck size={16} /> : <LuCircle size={15} />}
                    </Box>
                    <Text>{step.label}</Text>
                  </HStack>
                  <HStack gap={3} flexWrap="wrap">
                    {step.links.map((l) => (
                      <ChakraLink
                        key={l.to}
                        asChild
                        fontSize="xs"
                        fontWeight="semibold"
                        color="brand.fg"
                      >
                        <Link to={l.to}>{l.label}</Link>
                      </ChakraLink>
                    ))}
                  </HStack>
                </HStack>
              ))}
            </Stack>
          </Card.Body>
          <Card.Footer
            px={5}
            py={3}
            borderTopWidth="1px"
            borderColor={setup.ready ? "border.muted" : "orange.200"}
            justifyContent="space-between"
            flexWrap="wrap"
            gap={2}
          >
            <Text fontSize="xs" color="fg.muted">
              Help &amp; API Reference: explore endpoints or check live bid mode (`BIDS_LIVE`).
            </Text>
            <ChakraLink
              href={`${API_BASE}/docs`}
              target="_blank"
              rel="noreferrer"
              fontSize="xs"
              fontWeight="semibold"
              color="brand.fg"
              display="inline-flex"
              alignItems="center"
              gap={1.5}
            >
              Open API Docs (Swagger)
              <LuExternalLink size={13} aria-hidden="true" />
            </ChakraLink>
          </Card.Footer>
        </Card.Root>
      ) : null}

      <Stack gap={2.5}>
        <HStack justify="space-between">
          <Text fontSize="xs" color="fg.muted" className="tabular-nums">
            Showing {rows.length} of {total} bids
          </Text>
        </HStack>

        {loading && rows.length === 0 ? (
          <TableSkeleton rows={5} />
        ) : rows.length === 0 ? (
          <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
            <Card.Body p={6}>
              <EmptyState.Root py={4}>
                <EmptyState.Content>
                  <EmptyState.Indicator>
                    <LuInbox />
                  </EmptyState.Indicator>
                  <EmptyState.Title fontSize="md">No bids in this range yet</EmptyState.Title>
                  <EmptyState.Description fontSize="sm">
                    Head to Search Projects to inspect matches or place your first bid.
                  </EmptyState.Description>
                  <Button asChild size="sm" variant="outline" colorPalette="brand">
                    <Link to="/projects">Go to Search Projects</Link>
                  </Button>
                </EmptyState.Content>
              </EmptyState.Root>
            </Card.Body>
          </Card.Root>
        ) : (
          <MyBidsTable rows={rows} onViewBid={(id) => void openDetail(id)} detail={detail} />
        )}
      </Stack>
    </Stack>
  );
}
