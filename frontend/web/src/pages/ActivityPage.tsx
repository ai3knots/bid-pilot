import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { PageHeader } from "@/components/layout/PageHeader";
import { Surface } from "@/components/ui/surface";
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

  if (accountId == null) return <Text>Select an account.</Text>;

  const maxPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Account events and setting changes for the selected month."
        actions={
          <HStack>
            <label className="text-sm">
              Month
              <Input aria-label="Activity month" type="month" ml={2} w="auto" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            <Button size="sm" variant="outline" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
          </HStack>
        }
      />
      <HStack mb={4}>
        {(["all", "important", "other"] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? "solid" : "outline"} colorPalette="teal" onClick={() => setTab(t)}>
            {t === "all" ? "All" : t === "important" ? "Important" : "Other"}
          </Button>
        ))}
      </HStack>
      {items.length === 0 && !loading && <Text color="fg.muted">No activity this month.</Text>}
      {items.map((i) => (
        <Surface key={i.id} mb={2} data-testid="activity-row">
          <Text fontSize="xs" color="fg.muted">
            {new Date(i.at).toLocaleString()} · {i.importance}
            {i.action ? ` · ${i.action}` : ""}
          </Text>
          <Text fontSize="sm">{i.message}</Text>
        </Surface>
      ))}
      {total > pageSize && (
        <HStack mt={3} gap={2}>
          <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <Text fontSize="sm">
            Page {page} of {maxPage}
          </Text>
          <Button size="sm" variant="outline" disabled={page >= maxPage || loading} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </HStack>
      )}
    </>
  );
}
