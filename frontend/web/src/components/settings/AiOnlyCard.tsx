import { Card, Skeleton, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/api/client";
import type { BidSettings } from "@/api/types";
import { SaveBar } from "@/components/ui/save-bar";
import { Switch } from "@/components/ui/switch";
import { toaster } from "@/components/ui/toaster";

/** "Bid with AI only": when the AI cannot write a proposal the bid is not made, and no template stands in. */
export function AiOnlyCard({ accountId }: { accountId: number }) {
  const [saved, setSaved] = useState<BidSettings | null>(null);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api<BidSettings>(`/accounts/${accountId}/bids/settings`);
    setSaved(res.data);
    setDraft(res.data.aiOnly);
  }, [accountId]);

  useEffect(() => {
    setSaved(null);
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the setting", type: "error" }));
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const res = await api<BidSettings>(`/accounts/${accountId}/bids/settings`, { method: "PUT", json: { aiOnly: draft } });
      setSaved(res.data);
      setDraft(res.data.aiOnly);
      toaster.create({ title: res.data.aiOnly ? "AI-only bidding turned on" : "AI-only bidding turned off", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs" data-testid="ai-only-card">
      <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
        <Card.Title fontSize="sm" fontWeight="semibold">
          Bid with AI only
        </Card.Title>
      </Card.Header>
      <Card.Body p={5}>
        {saved === null ? (
          <Skeleton h="44px" maxW="420px" />
        ) : (
          <Stack gap={1}>
            <Switch checked={draft} disabled={busy} onCheckedChange={setDraft} aria-label="Bid with AI only">
              {draft ? "AI only" : "AI first, template if AI fails"}
            </Switch>
            <Text fontSize="xs" color="fg.muted" mt={1}>
              {draft
                ? "Autobid and quick bids are always AI proposals. If the AI cannot write one (no AI template for the skill, the project fails the AI filters, the provider is down, or the proposal fails the quality check) the bid is not made, and the reason is recorded in Activity."
                : "When the AI cannot write a proposal, the bid goes out from your templates instead."}
            </Text>
            <SaveBar dirty={draft !== saved.aiOnly} loading={busy} onSave={() => void save()} onReset={() => setDraft(saved.aiOnly)} />
          </Stack>
        )}
      </Card.Body>
    </Card.Root>
  );
}
