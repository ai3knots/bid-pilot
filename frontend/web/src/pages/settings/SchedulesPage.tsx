import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AutobidSchedule } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Surface } from "@/components/ui/surface";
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
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<AutobidSchedule[]>(`/accounts/${accountId}/autobid/schedules`);
    setSchedules(data);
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

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <>
      <PageHeader title="Autobidding Schedules" description="Weekly start times. Ops starts due schedules once a day." />
      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          {editingId != null ? "Edit schedule" : "New schedule"}
        </Text>
        <HStack flexWrap="wrap" gap={2} mb={3}>
          {DAY_LABELS.map(({ d, label }) => (
            <Checkbox key={d} checked={form.days.includes(d)} onCheckedChange={() => toggleDay(d)}>
              {label}
            </Checkbox>
          ))}
        </HStack>
        <HStack flexWrap="wrap" gap={3} mb={3}>
          <label className="text-sm font-medium">
            Start (HH:MM)
            <Input aria-label="Schedule start" mt={1} value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} w="120px" />
          </label>
          <label className="text-sm font-medium">
            Timezone (IANA)
            <Input
              aria-label="Timezone"
              mt={1}
              value={form.timezone}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              placeholder="Asia/Karachi"
              w="200px"
            />
          </label>
          <label className="text-sm font-medium">
            Stop after hours
            <Input
              type="number"
              mt={1}
              w="120px"
              value={form.stopAfterHours ?? ""}
              onChange={(e) => setForm({ ...form, stopAfterHours: e.target.value === "" ? null : Number(e.target.value) })}
            />
          </label>
          <label className="text-sm font-medium">
            Stop after bids
            <Input
              type="number"
              mt={1}
              w="120px"
              value={form.stopAfterBids ?? ""}
              onChange={(e) => setForm({ ...form, stopAfterBids: e.target.value === "" ? null : Number(e.target.value) })}
            />
          </label>
        </HStack>
        <Checkbox checked={form.enabled} onCheckedChange={(d) => setForm({ ...form, enabled: !!d.checked })} mb={3}>
          Enabled
        </Checkbox>
        <HStack gap={2}>
          <Button colorPalette="teal" loading={busy} onClick={() => void save()}>
            {editingId != null ? "Update" : "Add schedule"}
          </Button>
          {editingId != null && (
            <Button variant="outline" onClick={reset} disabled={busy}>
              Cancel
            </Button>
          )}
        </HStack>
      </Surface>

      {schedules.map((s) => (
        <Surface key={s.id} mb={2} py={3}>
          <HStack justify="space-between" flexWrap="wrap" gap={2}>
            <Text fontSize="sm">
              {s.days.map((d) => DAY_LABELS.find((x) => x.d === d)?.label ?? d).join(", ")} at {s.startTime} ({s.timezone})
              {s.stopAfterHours != null ? ` · stop ${s.stopAfterHours}h` : ""}
              {s.stopAfterBids != null ? ` · max ${s.stopAfterBids} bids` : ""}
              {s.enabled === false ? " · disabled" : ""}
            </Text>
            <HStack>
              <Button size="xs" variant="outline" onClick={() => startEdit(s)}>
                Edit
              </Button>
              <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(s.id)}>
                Delete
              </Button>
            </HStack>
          </HStack>
        </Surface>
      ))}
      {schedules.length === 0 && <Text color="fg.muted">No schedules yet.</Text>}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete schedule?"
        confirmLabel="Delete"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
