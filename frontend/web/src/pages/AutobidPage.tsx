import { Box, Button, Heading, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { Checkbox } from "@/components/ui/checkbox";
import { toaster } from "@/components/ui/toaster";

interface AutobidSettings {
  enabled: boolean;
  delaySeconds: number;
  intervalSeconds: number;
  timeLimitMinutes: number | null;
  bidsLimit: number | null;
  summary?: string;
}

interface Schedule {
  id: number;
  days: number[];
  startTime: string;
  timezone: string;
  stopAfterHours: number | null;
  stopAfterBids: number | null;
}

export function AutobidPage() {
  const { accountId, reload: reloadAccounts } = useAccount();
  const [settings, setSettings] = useState<AutobidSettings>({
    enabled: false,
    delaySeconds: 60,
    intervalSeconds: 60,
    timeLimitMinutes: null,
    bidsLimit: null,
  });
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [newStart, setNewStart] = useState("09:00");
  const [newTz, setNewTz] = useState("UTC");

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [s, sch] = await Promise.all([
      api<AutobidSettings>(`/accounts/${accountId}/autobid`),
      api<Schedule[]>(`/accounts/${accountId}/autobid/schedules`),
    ]);
    setSettings(s.data);
    setSchedules(sch.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const save = async () => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/autobid`, {
        method: "PUT",
        json: {
          enabled: settings.enabled,
          delaySeconds: settings.delaySeconds,
          intervalSeconds: settings.intervalSeconds,
          timeLimitMinutes: settings.timeLimitMinutes,
          bidsLimit: settings.bidsLimit,
        },
      });
      toaster.create({ title: "Autobid updated", type: "success" });
      await load();
      await reloadAccounts();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    }
  };

  const addSchedule = async () => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/autobid/schedules`, {
        method: "POST",
        json: { days: [1, 2, 3, 4, 5], startTime: newStart, timezone: newTz, stopAfterHours: 2, stopAfterBids: 10, enabled: true },
      });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not add schedule", type: "error" });
    }
  };

  const removeSchedule = async (id: number) => {
    if (accountId == null) return;
    await api(`/accounts/${accountId}/autobid/schedules/${id}`, { method: "DELETE" });
    await load();
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <Heading size="md">Autobidding</Heading>
      {settings.summary && (
        <Text fontSize="sm" color="fg.muted">
          {settings.summary}
        </Text>
      )}
      <Box bg="white" borderWidth="1px" rounded="md" p={4} className="grid gap-3 max-w-md">
        <Checkbox checked={settings.enabled} onCheckedChange={(d) => setSettings({ ...settings, enabled: !!d.checked })}>
          Enabled
        </Checkbox>
        <label className="text-sm">
          Delay (seconds)
          <Input type="number" mt={1} value={settings.delaySeconds} onChange={(e) => setSettings({ ...settings, delaySeconds: Number(e.target.value) })} />
        </label>
        <label className="text-sm">
          Interval (seconds)
          <Input
            type="number"
            mt={1}
            value={settings.intervalSeconds}
            onChange={(e) => setSettings({ ...settings, intervalSeconds: Number(e.target.value) })}
          />
        </label>
        <label className="text-sm">
          Time limit (minutes, blank = none)
          <Input
            type="number"
            mt={1}
            value={settings.timeLimitMinutes ?? ""}
            onChange={(e) => setSettings({ ...settings, timeLimitMinutes: e.target.value === "" ? null : Number(e.target.value) })}
          />
        </label>
        <label className="text-sm">
          Bids limit (blank = none)
          <Input
            type="number"
            mt={1}
            value={settings.bidsLimit ?? ""}
            onChange={(e) => setSettings({ ...settings, bidsLimit: e.target.value === "" ? null : Number(e.target.value) })}
          />
        </label>
        <Button colorPalette="teal" onClick={() => void save()}>
          Save autobid
        </Button>
      </Box>

      <Box>
        <Heading size="sm" mb={2}>
          Schedules
        </Heading>
        <HStack mb={3}>
          <Input value={newStart} onChange={(e) => setNewStart(e.target.value)} placeholder="09:00" w="120px" />
          <Input value={newTz} onChange={(e) => setNewTz(e.target.value)} placeholder="UTC" w="180px" />
          <Button size="sm" onClick={() => void addSchedule()}>
            Add weekday schedule
          </Button>
        </HStack>
        {schedules.map((s) => (
          <HStack key={s.id} justify="space-between" bg="white" borderWidth="1px" rounded="md" p={3} mb={2}>
            <Text fontSize="sm">
              Days {s.days.join(",")} at {s.startTime} ({s.timezone})
            </Text>
            <Button size="xs" variant="outline" colorPalette="red" onClick={() => void removeSchedule(s.id)}>
              Delete
            </Button>
          </HStack>
        ))}
      </Box>
    </Stack>
  );
}
