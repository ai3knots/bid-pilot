import { Box, Heading, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

interface ActivityItem {
  id: number;
  at: string;
  importance: string;
  message: string;
  action: string;
}

export function ActivityPage() {
  const { accountId } = useAccount();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const month = new Date().toISOString().slice(0, 7);

  useEffect(() => {
    if (accountId == null) return;
    void api<ActivityItem[]>(`/accounts/${accountId}/activity?month=${month}&tz=UTC`)
      .then(({ data }) => setItems(data))
      .catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [accountId, month]);

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <Heading size="md">Activity · {month}</Heading>
      {items.length === 0 && <Text color="fg.muted">No activity this month.</Text>}
      {items.map((i) => (
        <Box key={i.id} bg="white" borderWidth="1px" rounded="md" p={3}>
          <Text fontSize="xs" color="fg.muted">
            {i.at} · {i.importance}
          </Text>
          <Text fontSize="sm">{i.message}</Text>
        </Box>
      ))}
    </Stack>
  );
}
