import { Badge, Box, Button, Heading, HStack, Stack, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { FeedProject } from "@/api/types";
import { toaster } from "@/components/ui/toaster";
import { useEvents } from "@/hooks/useEvents";

interface PreviewOk {
  projectId: number;
  text: string;
  amount: number;
  periodDays: number;
}

export function FeedPage() {
  const { accountId } = useAccount();
  const [items, setItems] = useState<FeedProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewOk | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api<FeedProject[]>(`/accounts/${accountId}/projects?limit=25`);
      setItems(data);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to load feed");
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEvents(accountId, (ev) => {
    if (ev.type === "project.matched") {
      void load();
      toaster.create({ title: "New matching project", type: "info" });
    }
    if (ev.type === "bid.result") {
      void load();
      toaster.create({ title: "Bid result", type: "success" });
    }
  });

  const previewBid = async (projectId: number) => {
    if (accountId == null) return;
    setBusyId(projectId);
    try {
      const { data } = await api<{
        plan: { ok: true; amount: number; periodDays: number; proposal: { text: string } } | { ok: false; reason: string };
      }>(`/accounts/${accountId}/projects/${projectId}/preview-bid`, { method: "POST", json: {} });
      if (!data.plan.ok) {
        toaster.create({ title: `Preview: ${data.plan.reason}`, type: "warning" });
        return;
      }
      setPreview({ projectId, text: data.plan.proposal.text, amount: data.plan.amount, periodDays: data.plan.periodDays });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Preview failed", type: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const placeBid = async (projectId: number, body: Record<string, unknown> = {}) => {
    if (accountId == null) return;
    setBusyId(projectId);
    try {
      const { data } = await api<{ bid: { status: string; amount: number }; simulated: boolean }>(`/accounts/${accountId}/projects/${projectId}/bids`, {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: body,
      });
      toaster.create({
        title: `Bid ${data.bid.status}`,
        description: data.simulated ? `Simulated · ${data.bid.amount}` : String(data.bid.amount),
        type: "success",
      });
      setPreview(null);
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Place bid failed", type: "error" });
    } finally {
      setBusyId(null);
    }
  };

  if (accountId == null) return <Text>Connect a Freelancer account to see the feed.</Text>;

  return (
    <Stack gap={4}>
      <HStack justify="space-between">
        <Heading size="md">Project feed</Heading>
        <Button size="sm" variant="outline" onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
      </HStack>
      {error && <Text color="red.600">{error}</Text>}
      {items.length === 0 && !loading && <Text color="fg.muted">No projects yet. Start the ingest worker to poll Freelancer.</Text>}
      {items.map((p) => (
        <Box key={p.id} bg="white" borderWidth="1px" rounded="md" p={4}>
          <HStack justify="space-between" align="start" mb={2}>
            <Box>
              <Text fontWeight="semibold">{p.title}</Text>
              <Text fontSize="sm" color="fg.muted">
                {p.currency} {p.budget.min ?? "?"}–{p.budget.max ?? "?"} · {p.projectType} · {p.decision ?? "—"}
              </Text>
              {p.link && (
                <a href={p.link} target="_blank" rel="noreferrer" className="text-sm text-teal-700 underline">
                  Open on Freelancer
                </a>
              )}
            </Box>
            <HStack>
              {p.aiEligible && <Badge colorPalette="purple">AI</Badge>}
              {p.myBid && <Badge colorPalette="green">Bid {p.myBid.status}</Badge>}
              {p.suggested && (
                <Badge>
                  ~{p.suggested.amount} / {p.suggested.periodDays}d
                </Badge>
              )}
            </HStack>
          </HStack>
          <HStack gap={2} mt={3}>
            <Button size="sm" variant="outline" loading={busyId === p.id} onClick={() => void previewBid(p.id)}>
              Preview
            </Button>
            <Button size="sm" colorPalette="teal" disabled={!!p.myBid} loading={busyId === p.id} onClick={() => void placeBid(p.id)}>
              Place bid
            </Button>
          </HStack>
          {preview?.projectId === p.id && (
            <Box mt={3} p={3} bg="gray.50" rounded="md">
              <Text fontSize="sm" mb={2}>
                {preview.amount} {p.currency} · {preview.periodDays} days
              </Text>
              <Textarea value={preview.text} onChange={(e) => setPreview({ ...preview, text: e.target.value })} rows={8} mb={2} />
              <Button
                size="sm"
                colorPalette="teal"
                onClick={() => void placeBid(p.id, { text: preview.text, amount: preview.amount, periodDays: preview.periodDays })}
              >
                Place customized bid
              </Button>
            </Box>
          )}
        </Box>
      ))}
    </Stack>
  );
}
