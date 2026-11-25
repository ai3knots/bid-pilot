import { Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AutobidSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SaveBar } from "@/components/ui/save-bar";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function AutobidPage() {
  const { accountId, reload: reloadAccounts } = useAccount();
  const [settings, setSettings] = useState<AutobidSettings>({
    enabled: false,
    delaySeconds: 60,
    intervalSeconds: 60,
    timeLimitMinutes: null,
    bidsLimit: null,
  });
  const [busy, setBusy] = useState(false);
  const [confirmEnable, setConfirmEnable] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<AutobidSettings>(`/accounts/${accountId}/autobid`);
    setSettings(data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const persist = async (next: AutobidSettings) => {
    if (accountId == null) return;
    setBusy(true);
    try {
      const { data } = await api<AutobidSettings>(`/accounts/${accountId}/autobid`, {
        method: "PUT",
        json: {
          enabled: next.enabled,
          delaySeconds: next.delaySeconds,
          intervalSeconds: next.intervalSeconds,
          timeLimitMinutes: next.timeLimitMinutes,
          bidsLimit: next.bidsLimit,
        },
      });
      setSettings(data);
      toaster.create({ title: "Autobid updated", type: "success" });
      setConfirmEnable(false);
      await reloadAccounts();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const onToggleEnabled = (checked: boolean) => {
    if (checked && !settings.enabled) {
      setConfirmEnable(true);
      return;
    }
    void persist({ ...settings, enabled: checked });
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Autobidding"
        description="Safe defaults for delay, interval, and session limits. Schedules live on a separate page."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/settings/schedules">Manage schedules</Link>
          </Button>
        }
      />

      <Surface>
        {settings.summary && (
          <Text fontSize="sm" mb={3} fontWeight="600">
            {settings.summary}
            {settings.remainingBids != null ? ` · ${settings.remainingBids} bids left` : ""}
            {settings.remainingMinutes != null ? ` · ${settings.remainingMinutes} min left` : ""}
          </Text>
        )}
        <Checkbox checked={settings.enabled} onCheckedChange={(d) => onToggleEnabled(!!d.checked)} mb={4}>
          Autobidding enabled
        </Checkbox>
        <Stack gap={3} maxW="md">
          <label className="text-sm font-medium">
            Delay before first bid (seconds)
            <Input
              type="number"
              mt={1}
              value={settings.delaySeconds}
              onChange={(e) => setSettings({ ...settings, delaySeconds: Number(e.target.value) })}
            />
          </label>
          <label className="text-sm font-medium">
            Interval between bids (seconds)
            <Input
              type="number"
              mt={1}
              value={settings.intervalSeconds}
              onChange={(e) => setSettings({ ...settings, intervalSeconds: Number(e.target.value) })}
            />
          </label>
          <label className="text-sm font-medium">
            Time limit (minutes, blank = none)
            <Input
              type="number"
              mt={1}
              value={settings.timeLimitMinutes ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, timeLimitMinutes: e.target.value === "" ? null : Number(e.target.value) })
              }
            />
          </label>
          <label className="text-sm font-medium">
            Bids limit (blank = none)
            <Input
              type="number"
              mt={1}
              value={settings.bidsLimit ?? ""}
              onChange={(e) => setSettings({ ...settings, bidsLimit: e.target.value === "" ? null : Number(e.target.value) })}
            />
          </label>
        </Stack>
        <SaveBar loading={busy} onSave={() => void persist(settings)} saveLabel="Save settings" />
        <HStack mt={4}>
          <Text fontSize="sm" color="fg.muted">
            Weekly start times →
          </Text>
          <Button asChild size="sm" variant="ghost">
            <Link to="/settings/schedules">Autobidding Schedules</Link>
          </Button>
        </HStack>
      </Surface>

      <ConfirmDialog
        open={confirmEnable}
        title="Enable autobidding?"
        description="Bids will be placed automatically using your filters, templates, and pricing rules. Keep schedules and limits reviewed."
        confirmLabel="Enable"
        tone="primary"
        loading={busy}
        onCancel={() => setConfirmEnable(false)}
        onConfirm={() => void persist({ ...settings, enabled: true })}
      />
    </Stack>
  );
}
