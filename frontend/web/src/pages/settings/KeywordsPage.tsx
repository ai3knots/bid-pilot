import {
  Alert,
  Button,
  EmptyState,
  HStack,
  IconButton,
  Input,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuBan, LuPlus, LuTrash2 } from "react-icons/lu";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { AppNativeSelect } from "@/components/ui/native-select";
import { useFilters } from "@/hooks/useFilters";

interface Row {
  keyword: string;
  scope: "both" | "title" | "description";
}

export function KeywordsPage() {
  const { accountId, form, patch, loading, error, load } = useFilters("bid");
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setRows(
      (form.excludedKeywords ?? []).map((k) => ({
        keyword: k.keyword,
        scope: (k.scope as Row["scope"]) || "both",
      })),
    );
  }, [form]);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;
  if (error && !form) {
    return (
      <Alert.Root status="error" variant="subtle" rounded="md">
        <Alert.Indicator />
        <Alert.Content>
          <HStack justify="space-between" w="full" flexWrap="wrap" gap={2}>
            <Alert.Description fontSize="sm">{error}</Alert.Description>
            <Button size="xs" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </HStack>
        </Alert.Content>
      </Alert.Root>
    );
  }
  if (!form) return <CardSkeleton count={1} />;

  const update = (i: number, patchRow: Partial<Row>) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patchRow } : r)));
  };

  const submit = () => {
    const excludedKeywords = rows
      .map((r) => ({ keyword: r.keyword.trim(), scope: r.scope }))
      .filter((r) => r.keyword.length >= 2);
    setSaving(true);
    void patch({ excludedKeywords }).finally(() => setSaving(false));
  };

  return (
    <SettingsCard
      title="Excluded Keywords"
      onSubmit={submit}
      submitting={saving || loading}
      footerLeft={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setRows((prev) => [...prev, { keyword: "", scope: "both" }])}
        >
          <LuPlus size={14} />
          Add Keyword
        </Button>
      }
    >
      <Stack gap={4}>
        <SettingsNotice>
          BidPilot will not place bids automatically on projects containing any of your excluded keywords.
        </SettingsNotice>

        {rows.length === 0 ? (
          <EmptyState.Root py={6}>
            <EmptyState.Content>
              <EmptyState.Indicator>
                <LuBan />
              </EmptyState.Indicator>
              <EmptyState.Title fontSize="sm">No excluded keywords yet</EmptyState.Title>
              <EmptyState.Description fontSize="xs">
                Click Add Keyword below to filter out unwanted phrases from titles or descriptions.
              </EmptyState.Description>
            </EmptyState.Content>
          </EmptyState.Root>
        ) : (
          <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
            <Table.Root size="sm">
              <Table.Header bg="bg.subtle">
                <Table.Row>
                  <Table.ColumnHeader w="56px">No.</Table.ColumnHeader>
                  <Table.ColumnHeader minW="200px">Keyword</Table.ColumnHeader>
                  <Table.ColumnHeader minW="210px" w="220px">Scope</Table.ColumnHeader>
                  <Table.ColumnHeader w="56px" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((r, i) => (
                  <Table.Row key={i}>
                    <Table.Cell className="tabular-nums" color="fg.muted">
                      {i + 1}
                    </Table.Cell>
                    <Table.Cell>
                      <Input
                        size="sm"
                        aria-label={`Keyword ${i + 1}`}
                        placeholder="Keyword to exclude"
                        value={r.keyword}
                        onChange={(e) => update(i, { keyword: e.target.value })}
                        bg="bg.panel"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <AppNativeSelect
                        aria-label={`Scope ${i + 1}`}
                        value={r.scope}
                        onChange={(e) => update(i, { scope: e.target.value as Row["scope"] })}
                      >
                        <option value="both">Title and Description</option>
                        <option value="title">Title only</option>
                        <option value="description">Description only</option>
                      </AppNativeSelect>
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <IconButton
                        type="button"
                        size="xs"
                        variant="ghost"
                        colorPalette="red"
                        aria-label={`Delete row ${i + 1}`}
                        onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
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
      </Stack>
    </SettingsCard>
  );
}
