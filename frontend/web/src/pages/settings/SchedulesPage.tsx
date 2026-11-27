import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuCalendarClock, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AutobidSchedule } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import { TimeSelect } from "@/components/ui/time-select";
import { TimezoneSelect } from "@/components/ui/timezone-select";
import { toaster } from "@/components/ui/toaster";

const DAY_LABELS = [
  { d: 0, label: "Sun" },
  { d: 1, label: "Mon" },
  { d: 2, label: "Tue" },
  { d: 3, label: "Wed" },
  { d: 4, label: "Thu" },
  { d: 5, label: "Fri" },
  { d: 6, label: "Sat" },
];

const emptyForm = () => ({
  days: [1, 2, 3, 4, 5] as number[],
  startTime: "09:00",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  stopAfterHours: 2 as number | null,
  stopAfterBids: 10 as number | null,
  enabled: true,
});

export function SchedulesPage() {
  const { accountId } = useAccount();
  const [schedules, setSchedules] = useState<AutobidSchedule[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const { data } = await api<AutobidSchedule[]>(`/accounts/${accountId}/autobid/schedules`);
      setSchedules(data);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const toggleDay = (d: number) => {
    setForm((prev) => {
      const has = prev.days.includes(d);
      const days = has ? prev.days.filter((x) => x !== d) : [...prev.days, d].sort((a, b) => a - b);
      return { ...prev, days };
    });
  };

  const reset = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormOpen(false);
  };

  const openNew = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormOpen(true);
  };

  const startEdit = (s: AutobidSchedule) => {
    setEditingId(s.id);
    setForm({
      days: [...s.days],
      startTime: s.startTime,
      timezone: s.timezone,
      stopAfterHours: s.stopAfterHours,
      stopAfterBids: s.stopAfterBids,
      enabled: s.enabled ?? true,
    });
    setFormOpen(true);
  };

  const save = async () => {
    if (accountId == null) return;
    if (!form.days.length || !/^\d{2}:\d{2}$/.test(form.startTime)) {
      toaster.create({ title: "Pick at least one day and a HH:MM start time", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const body = {
        days: form.days,
        startTime: form.startTime,
        timezone: form.timezone.trim() || "UTC",
        stopAfterHours: form.stopAfterHours,
        stopAfterBids: form.stopAfterBids,
        enabled: form.enabled,
      };
      if (editingId != null) {
        await api(`/accounts/${accountId}/autobid/schedules/${editingId}`, { method: "PUT", json: body });
        toaster.create({ title: "Schedule updated", type: "success" });
      } else {
        await api(`/accounts/${accountId}/autobid/schedules`, { method: "POST", json: body });
        toaster.create({ title: "Schedule created", type: "success" });
      }
      reset();
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (accountId == null || deleteId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/autobid/schedules/${deleteId}`, { method: "DELETE" });
      toaster.create({ title: "Schedule deleted", type: "success" });
      if (editingId === deleteId) reset();
      setDeleteId(null);
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Delete failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Autobidding Schedules"
        actions={
          !formOpen ? (
            <Button size="sm" colorPalette="brand" onClick={openNew}>
              <LuPlus size={14} />
              Add Schedule
            </Button>
          ) : null
        }
      />

      {formOpen || editingId != null ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
              <Card.Title fontSize="sm" fontWeight="semibold">
                {editingId != null ? "Edit schedule" : "New schedule"}
              </Card.Title>
              <Switch
                checked={form.enabled}
                onCheckedChange={(checked) => setForm({ ...form, enabled: checked })}
                aria-label="Enabled"
              >
                <Text fontSize="sm">Enabled</Text>
              </Switch>
            </HStack>
          </Card.Header>

          <Card.Body p={5}>
            <Stack gap={4}>
              <Stack gap={1.5}>
                <Text fontSize="sm" fontWeight="medium" color="fg">
                  Days of week
                </Text>
                <HStack flexWrap="wrap" gap={2.5}>
                  {DAY_LABELS.map(({ d, label }) => (
                    <Checkbox
                      key={d}
                      size="sm"
                      cursor="pointer"
                      ids={{ hiddenInput: `schedule-day-${d}` }}
                      checked={form.days.includes(d)}
                      onCheckedChange={() => toggleDay(d)}
                    >
                      <Text fontSize="sm">{label}</Text>
                    </Checkbox>
                  ))}
                </HStack>
              </Stack>

              <SimpleGrid columns={{ base: 1, sm: 2, xl: 4 }} gap={4}>
                <Field label="Start time">
                  <TimeSelect
                    aria-label="Schedule start"
                    value={form.startTime}
                    onChange={(startTime) => setForm({ ...form, startTime })}
                  />
                </Field>

                <Field label="Timezone (IANA)">
                  <TimezoneSelect
                    aria-label="Timezone"
                    value={form.timezone}
                    onChange={(timezone) => setForm({ ...form, timezone })}
                  />
                </Field>

                <Field label="Stop after hours">
                  <UnitNumberInput
                    min={1}
                    unit="hrs"
                    placeholder="Unlimited"
                    value={form.stopAfterHours}
                    onValueChange={(v) => setForm({ ...form, stopAfterHours: v })}
                  />
                </Field>

                <Field label="Stop after bids">
                  <UnitNumberInput
                    min={1}
                    unit="bids"
                    placeholder="Unlimited"
                    value={form.stopAfterBids}
                    onValueChange={(v) => setForm({ ...form, stopAfterBids: v })}
                  />
                </Field>
              </SimpleGrid>
            </Stack>
          </Card.Body>

          <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack gap={2}>
              <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void save()}>
                {editingId != null ? "Update" : "Add schedule"}
              </Button>
              <Button size="sm" variant="outline" onClick={reset} disabled={busy}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      {loading && schedules.length === 0 ? (
        <CardSkeleton count={2} />
      ) : schedules.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuCalendarClock />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No schedules yet</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Add a weekly start time to run autobidding automatically during selected windows.
                </EmptyState.Description>
                {!formOpen ? (
                  <Button size="sm" colorPalette="brand" onClick={openNew}>
                    <LuPlus size={14} />
                    Add Schedule
                  </Button>
                ) : null}
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Stack gap={2.5}>
          {schedules.map((s) => (
            <Card.Root key={s.id} variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <HStack justify="space-between" flexWrap="wrap" gap={3}>
                  <Stack gap={1}>
                    <HStack gap={2} flexWrap="wrap">
                      <Text fontSize="sm" fontWeight="semibold" color="fg">
                        {s.days.map((d) => DAY_LABELS.find((x) => x.d === d)?.label ?? d).join(", ")} at {s.startTime}
                      </Text>
                      <Badge size="xs" variant="outline">
                        {s.timezone}
                      </Badge>
                      <Badge size="xs" variant="subtle" colorPalette={s.enabled === false ? "gray" : "green"}>
                        {s.enabled === false ? "Disabled" : "Enabled"}
                      </Badge>
                    </HStack>
                    <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                      {s.stopAfterHours != null ? `Stop after ${s.stopAfterHours}h` : "No hour cap"}
                      {" · "}
                      {s.stopAfterBids != null ? `Max ${s.stopAfterBids} bids` : "No bid cap"}
                    </Text>
                  </Stack>
                  <HStack gap={2}>
                    <Button size="xs" variant="outline" onClick={() => startEdit(s)}>
                      <LuPencil size={12} />
                      Edit
                    </Button>
                    <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(s.id)}>
                      <LuTrash2 size={12} />
                      Delete
                    </Button>
                  </HStack>
                </HStack>
              </Card.Body>
            </Card.Root>
          ))}
        </Stack>
      )}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete schedule?"
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Stack>
  );
}
