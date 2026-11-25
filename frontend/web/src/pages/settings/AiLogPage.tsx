import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { PageHeader } from "@/components/layout/PageHeader";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const from = `${month}-01`;
  const last = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  const to = `${month}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

export function AiLogPage() {
  const { accountId } = useAccount();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<{
    totals: { count: number; ai: number; basic: number; external: number };
    tokens?: { prompt?: number; completion?: number; total?: number } | null;
    byModel?: Record<string, number> | null;
  } | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { from, to } = monthBounds(month);
    setLoading(true);
    try {
      const { data } = await api<{
        totals: { count: number; ai: number; basic: number; external: number };
        tokens?: { prompt?: number; completion?: number; total?: number } | null;
        byModel?: Record<string, number> | null;
      }>(`/accounts/${accountId}/bids/stats?from=${from}&to=${to}&tz=UTC`);
      setStats(data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [accountId, month]);

  useEffect(() => {
    void load();
  }, [load]);

  if (accountId == null) return <Text>Select an account.</Text>;

  const models = stats?.byModel ? Object.entries(stats.byModel) : [];

  return (
    <>
      <PageHeader
        title="AI Bids Log"
        description="AI vs template bid volume for the selected month (from bid stats)."
        actions={
          <HStack>
            <Input aria-label="AI log month" type="month" w="auto" value={month} onChange={(e) => setMonth(e.target.value)} />
            <Button size="sm" variant="outline" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
          </HStack>
        }
      />
      <Surface>
        {loading && !stats && <Text>Loading…</Text>}
        {stats && (
          <>
            <div className="bp-settings-form-grid bp-settings-form-grid--2">
              <div>
                <Text fontSize="xs" color="fg.muted">
                  Total bids
                </Text>
                <Text fontSize="2xl" fontWeight="700">
                  {stats.totals.count}
                </Text>
              </div>
              <div>
                <Text fontSize="xs" color="fg.muted">
                  AI bids
                </Text>
                <Text fontSize="2xl" fontWeight="700">
                  {stats.totals.ai}
                </Text>
              </div>
              <div>
                <Text fontSize="xs" color="fg.muted">
                  Template bids
                </Text>
                <Text fontWeight="600">{stats.totals.basic}</Text>
              </div>
              <div>
                <Text fontSize="xs" color="fg.muted">
                  Custom / external
                </Text>
                <Text fontWeight="600">{stats.totals.external}</Text>
              </div>
            </div>
            {models.length > 0 && (
              <div style={{ marginTop: "1rem" }}>
                <Text fontWeight="600" mb={2}>
                  By model
                </Text>
                {models.map(([name, count]) => (
                  <Text key={name} fontSize="sm">
                    {name}: {count}
                  </Text>
                ))}
              </div>
            )}
            {stats.tokens && (
              <Text fontSize="sm" mt={3} color="fg.muted">
                Tokens — prompt {stats.tokens.prompt ?? "—"}, completion {stats.tokens.completion ?? "—"}, total{" "}
                {stats.tokens.total ?? "—"}
              </Text>
            )}
            {stats.totals.count === 0 && (
              <Text mt={3} color="fg.muted">
                No bids recorded for this month.
              </Text>
            )}
          </>
        )}
      </Surface>
    </>
  );
}
