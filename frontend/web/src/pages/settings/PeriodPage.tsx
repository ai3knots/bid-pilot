import {
  Button,
  Card,
  EmptyState,
  HStack,
  IconButton,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuCalendarRange, LuPlus, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { PeriodRule, PricingSettings } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Field } from "@/components/ui/field";
import { UnitNumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { toaster } from "@/components/ui/toaster";

export function PeriodPage() {
  const { accountId } = useAccount();
  const [settings, setSettings] = useState<PricingSettings>({ lowerPct: 100, higherPct: 100, defaultPeriodDays: 7 });
  const [rules, setRules] = useState<PeriodRule[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, r] = await Promise.all([
      api<PricingSettings>(`/accounts/${accountId}/pricing`),
      api<PeriodRule[]>(`/accounts/${accountId}/pricing/period-rules`),
    ]);
    setSettings(s.data);
    setRules(r.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const saveDefault = async () => {
    if (accountId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing`, {
        method: "PUT",
        json: {
          lowerPct: settings.lowerPct,
          higherPct: settings.higherPct,
          defaultPeriodDays: settings.defaultPeriodDays,
        },
      });
      toaster.create({ title: "Default period saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const saveRules = async () => {
    if (accountId == null) return;
    for (const r of rules) {
      if (r.lowerPriceUsd > r.higherPriceUsd) {
        toaster.create({ title: "Each rule needs lower price ≤ higher price", type: "warning" });
        return;
      }
      if (r.days < 1) {
        toaster.create({ title: "Days must be at least 1", type: "warning" });
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/pricing/period-rules`, { method: "PUT", json: { rules } });
      toaster.create({ title: "Period rules saved", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Project Period"
        description="Map bid amount ranges to delivery period (days)."
      />

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Card.Title fontSize="sm" fontWeight="semibold">
            Default delivery period
          </Card.Title>
        </Card.Header>
        <Card.Body p={5}>
          <Field label="Default period (days)" maxW="220px">
            <UnitNumberInput
              min={1}
              unit="days"
              value={settings.defaultPeriodDays}
              onValueChange={(v) => setSettings({ ...settings, defaultPeriodDays: v ?? 1 })}
            />
          </Field>
          <SaveBar loading={busy} onSave={() => void saveDefault()} saveLabel="Save default" />
        </Card.Body>
      </Card.Root>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Card.Title fontSize="sm" fontWeight="semibold">
              Price → days tiers
            </Card.Title>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setRules((p) => [...p, { lowerPriceUsd: 0, higherPriceUsd: 500, days: 7 }])}
            >
              <LuPlus size={13} />
              Add tier
            </Button>
          </HStack>
        </Card.Header>
        <Card.Body p={5}>
          {rules.length === 0 ? (
            <EmptyState.Root py={4}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuCalendarRange />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="sm">No price-to-period tiers</EmptyState.Title>
                <EmptyState.Description fontSize="xs">
                  Add a tier above to automatically adjust delivery days based on bid amount.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          ) : (
            <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
              <Table.Root size="sm">
                <Table.Header bg="bg.subtle">
                  <Table.Row>
                    <Table.ColumnHeader>Lower price (USD)</Table.ColumnHeader>
                    <Table.ColumnHeader>Higher price (USD)</Table.ColumnHeader>
                    <Table.ColumnHeader>Delivery period</Table.ColumnHeader>
                    <Table.ColumnHeader w="56px" />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rules.map((r, i) => (
                    <Table.Row key={i}>
                      <Table.Cell>
                        <UnitNumberInput
                          min={0}
                          prefix="$"
                          aria-label={`Tier ${i + 1} lower price`}
                          value={r.lowerPriceUsd}
                          onValueChange={(v) =>
                            setRules((p) => p.map((x, j) => (j === i ? { ...x, lowerPriceUsd: v ?? 0 } : x)))
                          }
                        />
                      </Table.Cell>
                      <Table.Cell>
                        <UnitNumberInput
                          min={0}
                          prefix="$"
                          aria-label={`Tier ${i + 1} higher price`}
                          value={r.higherPriceUsd}
                          onValueChange={(v) =>
                            setRules((p) => p.map((x, j) => (j === i ? { ...x, higherPriceUsd: v ?? 0 } : x)))
                          }
                        />
                      </Table.Cell>
                      <Table.Cell>
                        <UnitNumberInput
                          min={1}
                          unit="days"
                          aria-label={`Tier ${i + 1} days`}
                          value={r.days}
                          onValueChange={(v) =>
                            setRules((p) => p.map((x, j) => (j === i ? { ...x, days: v ?? 1 } : x)))
                          }
                        />
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <IconButton
                          size="xs"
                          variant="ghost"
                          colorPalette="red"
                          aria-label={`Remove tier ${i + 1}`}
                          onClick={() => setRules((p) => p.filter((_, j) => j !== i))}
                        >
                          <LuTrash2 size={14} />
                        </IconButton>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Table.ScrollArea>
          )}
          <SaveBar loading={busy} onSave={() => void saveRules()} saveLabel="Save period rules" />
        </Card.Body>
      </Card.Root>
    </Stack>
  );
}
