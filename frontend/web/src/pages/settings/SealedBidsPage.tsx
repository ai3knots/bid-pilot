import { Alert, Card, List, Skeleton, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { BidSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SaveBar } from "@/components/ui/save-bar";
import { Switch } from "@/components/ui/switch";
import { toaster } from "@/components/ui/toaster";

export function SealedBidsPage() {
  const { accountId } = useAccount();
  const [saved, setSaved] = useState<BidSettings | null>(null);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const res = await api<BidSettings>(`/accounts/${accountId}/bids/settings`);
    setSaved(res.data);
    setDraft(res.data.sealedBids);
  }, [accountId]);

  useEffect(() => {
    setSaved(null);
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Could not load the setting", type: "error" }));
  }, [load]);

  const save = async () => {
    if (accountId == null) return;
    setBusy(true);
    try {
      const res = await api<BidSettings>(`/accounts/${accountId}/bids/settings`, { method: "PUT", json: { sealedBids: draft } });
      setSaved(res.data);
      setDraft(res.data.sealedBids);
      toaster.create({ title: res.data.sealedBids ? "Sealed bids turned on" : "Sealed bids turned off", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const dirty = saved !== null && draft !== saved.sealedBids;

  return (
    <Stack gap={4} data-testid="sealed-bids-page">
      <PageHeader title="Sealed Bids" />

      <Alert.Root status="warning" variant="subtle" rounded="md" borderWidth="1px" borderColor="orange.200" data-testid="sealed-bids-warning">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title fontSize="sm" fontWeight="bold">
            ATTENTION!
          </Alert.Title>
          <Alert.Description fontSize="sm">
            <List.Root as="ul" gap={1.5} ps={4} mt={1}>
              <List.Item>Be cautious when activating the free sealed bids option.</List.Item>
              <List.Item>
                BidPilot cannot check your sealed bids status. If you enable without having free sealed bids, BidPilot will keep placing sealed bids on Freelancer, and Freelancer may issue a
                warning for placing unauthorized sealed bids.
              </List.Item>
              <List.Item>When your free sealed bids end, disable the option in BidPilot to avoid warnings.</List.Item>
              <List.Item>BidPilot is not responsible for any warning from Freelancer.</List.Item>
              <List.Item>By enabling free sealed bids, you agree to all the above terms.</List.Item>
            </List.Root>
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Body p={5}>
          {saved === null ? (
            <Skeleton h="44px" maxW="420px" />
          ) : (
            <Stack gap={1}>
              <Text fontSize="sm" fontWeight="medium" color="fg">
                Do you have unlimited sealed bids?
              </Text>
              <Switch checked={draft} disabled={busy} onCheckedChange={setDraft} aria-label="Do you have unlimited sealed bids?">
                {draft ? "Yes, I have" : "No, I don't"}
              </Switch>
              <Text fontSize="xs" color="fg.muted" mt={1}>
                {draft
                  ? "Every bid this account makes, by autobid or by hand, is sealed right after it is placed: its amount is hidden from other bidders. If Freelancer does not seal one, the bid still stands and Activity says so."
                  : "Bids are sent as ordinary, open bids."}
              </Text>
              <SaveBar dirty={dirty} loading={busy} onSave={() => void save()} onReset={() => setDraft(saved.sealedBids)} />
            </Stack>
          )}
        </Card.Body>
      </Card.Root>
    </Stack>
  );
}
