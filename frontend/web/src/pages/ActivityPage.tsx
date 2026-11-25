import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  SegmentGroup,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuBell, LuRefreshCw } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";

interface ActivityItem {
  id: number;
  at: string;
  importance: string;
  message: string;
  action: string;
}

type Tab = "all" | "important" | "other";

export function ActivityPage() {
  const { accountId } = useAccount();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [tab, setTab] = useState<Tab>("all");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const pageSize = 50;

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ month, tz: "UTC", page: String(page), pageSize: String(pageSize) });
      if (tab !== "all") qs.set("importance", tab);
      const res = await api<ActivityItem[]>(`/accounts/${accountId}/activity?${qs}`);
      setItems(res.data);
      setTotal(Number(res.meta.total ?? res.data.length));
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, month, tab, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [month, tab]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const maxPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <Stack gap={4}>
      <PageHeader
        title="Notifications"
        description="Account events and setting changes for the selected month."
        actions={
          <HStack gap={2} align="flex-end" flexWrap="wrap">
            <Field label="Month" w="auto">
              <Input
                aria-label="Activity month"
                type="month"
                size="sm"
                w="auto"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                bg="bg.panel"
              />
            </Field>
            <Button size="sm" variant="outline" loading={loading} onClick={() => void load()}>
              <LuRefreshCw size={14} />
              Refresh
            </Button>
          </HStack>
        }
      />

      <SegmentGroup.Root
        size="sm"
        value={tab}
        onValueChange={(d) => {
          if (d.value === "all" || d.value === "important" || d.value === "other") setTab(d.value);
        }}
        w="fit-content"
      >
        <SegmentGroup.Indicator />
        <SegmentGroup.Item value="all">
          <SegmentGroup.ItemText>All</SegmentGroup.ItemText>
          <SegmentGroup.ItemHiddenInput />
        </SegmentGroup.Item>
        <SegmentGroup.Item value="important">
          <SegmentGroup.ItemText>Important</SegmentGroup.ItemText>
          <SegmentGroup.ItemHiddenInput />
        </SegmentGroup.Item>
        <SegmentGroup.Item value="other">
          <SegmentGroup.ItemText>Other</SegmentGroup.ItemText>
          <SegmentGroup.ItemHiddenInput />
        </SegmentGroup.Item>
      </SegmentGroup.Root>

      {loading && items.length === 0 ? (
        <CardSkeleton count={3} />
      ) : items.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuBell />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No activity this month</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Account events, autobid starts/stops, and setting updates appear here.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Stack gap={2}>
          {items.map((i) => (
            <Card.Root
              key={i.id}
              data-testid="activity-row"
              variant="outline"
              bg="bg.panel"
              borderColor="border"
              shadow="xs"
            >
              <Card.Body p={3.5}>
                <Stack gap={1}>
                  <HStack gap={2} flexWrap="wrap">
                    <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                      {new Date(i.at).toLocaleString()}
                    </Text>
                    <Badge
                      size="xs"
                      variant="subtle"
                      colorPalette={i.importance === "important" ? "orange" : "gray"}
                    >
                      {i.importance}
                    </Badge>
                    {i.action ? (
                      <Badge size="xs" variant="outline">
                        {i.action}
                      </Badge>
                    ) : null}
                  </HStack>
                  <Text fontSize="sm" color="fg">
                    {i.message}
                  </Text>
                </Stack>
              </Card.Body>
            </Card.Root>
          ))}
        </Stack>
      )}

      {total > pageSize ? (
        <HStack gap={2.5}>
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <Text fontSize="xs" color="fg.muted" className="tabular-nums">
            Page {page} of {maxPage}
          </Text>
          <Button
            size="sm"
            variant="outline"
            disabled={page >= maxPage || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </HStack>
      ) : null}
    </Stack>
  );
}
