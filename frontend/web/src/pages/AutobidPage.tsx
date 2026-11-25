import {
  Alert,
  Button,
  Card,
  HStack,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuCalendarClock } from "react-icons/lu";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AutobidSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { Switch } from "@/components/ui/switch";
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

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Autobidding"
        description="Safe defaults for delay, interval, and session limits. Schedules live on a separate page."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/settings/schedules">
              <LuCalendarClock size={14} />
              Manage schedules
            </Link>
          </Button>
        }
      />

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Card.Title fontSize="sm" fontWeight="semibold">
              Session Guardrails
            </Card.Title>
            <Switch
              checked={settings.enabled}
              onCheckedChange={onToggleEnabled}
              aria-label="Autobidding enabled"
            >
              <Text fontSize="sm" fontWeight="medium">
                Autobidding enabled
              </Text>
            </Switch>
          </HStack>
        </Card.Header>

        <Card.Body p={5}>
          <Stack gap={4}>
            {settings.summary ? (
              <Alert.Root status={settings.enabled ? "info" : "neutral"} variant="subtle" rounded="md">
                <Alert.Indicator />
                <Alert.Description fontSize="sm" fontWeight="medium">
                  {settings.summary}
                  {settings.remainingBids != null ? ` · ${settings.remainingBids} bids left` : ""}
                  {settings.remainingMinutes != null ? ` · ${settings.remainingMinutes} min left` : ""}
                </Alert.Description>
              </Alert.Root>
            ) : null}

            <SimpleGrid columns={{ base: 1, sm: 2 }} gap={4} maxW="640px">
              <Field label="Delay before first bid">
                <UnitNumberInput
                  min={0}
                  unit="sec"
                  value={settings.delaySeconds}
                  onValueChange={(v) => setSettings({ ...settings, delaySeconds: v ?? 0 })}
                />
              </Field>
              <Field label="Interval between bids">
                <UnitNumberInput
                  min={0}
                  unit="sec"
                  value={settings.intervalSeconds}
                  onValueChange={(v) => setSettings({ ...settings, intervalSeconds: v ?? 0 })}
                />
              </Field>
              <Field label="Time limit" helperText="Leave blank for no time limit.">
                <UnitNumberInput
                  min={1}
                  unit="min"
                  placeholder="Unlimited"
                  value={settings.timeLimitMinutes}
                  onValueChange={(v) => setSettings({ ...settings, timeLimitMinutes: v })}
                />
              </Field>
              <Field label="Bids limit" helperText="Leave blank for no bid count cap.">
                <UnitNumberInput
                  min={1}
                  unit="bids"
                  placeholder="Unlimited"
                  value={settings.bidsLimit}
                  onValueChange={(v) => setSettings({ ...settings, bidsLimit: v })}
                />
              </Field>
            </SimpleGrid>

            <SaveBar loading={busy} onSave={() => void persist(settings)} saveLabel="Save settings" />
          </Stack>
        </Card.Body>

        <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <HStack gap={2}>
            <Text fontSize="sm" color="fg.muted">
              Weekly start times →
            </Text>
            <Button asChild size="xs" variant="outline">
              <Link to="/settings/schedules">Autobidding Schedules</Link>
            </Button>
          </HStack>
        </Card.Footer>
      </Card.Root>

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
