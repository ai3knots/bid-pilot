import { Alert, Badge, Button, Card, EmptyState, HStack, Stack, Table, Text, Textarea } from "@chakra-ui/react";
import { useState } from "react";
import { LuIdCard, LuPencil, LuRefreshCw } from "react-icons/lu";
import type { FreelancerProfile } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { Field } from "@/components/ui/field";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { Switch } from "@/components/ui/switch";
import { useProfiles } from "@/hooks/useProfiles";

const MAX_LENGTH = 4000;

export function AiProjectMatchPage() {
  const { accountId, overview, loading, syncing, sync, saveDescription, setAiMatch } = useProfiles();
  const [editing, setEditing] = useState<FreelancerProfile | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const profiles = overview?.profiles ?? [];
  const aiMatch = overview?.aiMatch;
  // The table is read from the loaded list, so an edit in progress always shows the profile as saved.
  const current = editing ? (profiles.find((p) => p.id === editing.id) ?? editing) : null;

  const startEdit = (p: FreelancerProfile) => {
    setEditing(p);
    setDraft(p.description);
  };
  const stopEdit = () => {
    setEditing(null);
    setDraft("");
  };

  const save = async (text: string | null) => {
    if (!current) return;
    setSaving(true);
    // Text identical to Freelancer's is not an override: it would stop following Freelancer's changes for nothing.
    const result = await saveDescription(current.id, text !== null && text.trim() === current.defaultDescription.trim() ? null : text);
    setSaving(false);
    if (result) stopEdit();
  };

  const toggle = async (enabled: boolean) => {
    setSwitching(true);
    await setAiMatch(enabled);
    setSwitching(false);
  };

  return (
    <Stack gap={4} data-testid="ai-project-match-page">
      <PageHeader
        title="AI Project Match"
        actions={
          <Button size="sm" colorPalette="brand" loading={syncing} onClick={() => void sync()}>
            <LuRefreshCw size={14} />
            Refresh Profiles
          </Button>
        }
      />

      <Alert.Root status="info" variant="subtle" rounded="md">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description fontSize="sm">
            BidPilot uses AI to check whether a project matches your profile. You can customise each profile&apos;s description inside BidPilot to get more accurate matches. A description you
            have not edited is the one from Freelancer.
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>
      <SettingsNotice>This section shows only the synced general profile and sub-profiles of this Freelancer account. Click Refresh Profiles to sync them.</SettingsNotice>

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Body px={5} py={4}>
          <HStack gap={4} align="center" justify="space-between" flexWrap="wrap">
            <Stack gap={0.5} flex="1" minW="260px">
              <Text fontSize="sm" fontWeight="medium" color="fg">
                AI project matching status for this account.
              </Text>
              <Text fontSize="xs" color="fg.muted">
                When turned on, autobid asks the AI whether a project matches one of your profiles before it bids, and skips the project when none does. Manual bids are never blocked.
              </Text>
            </Stack>
            <Switch
              checked={aiMatch?.enabled ?? false}
              disabled={!overview || switching}
              onCheckedChange={(on) => void toggle(on)}
              aria-label="AI project match"
            >
              {aiMatch?.enabled ? "On" : "Off"}
            </Switch>
          </HStack>
          {aiMatch?.enabled && !aiMatch.active && aiMatch.inactiveReason ? (
            <Alert.Root status="warning" variant="subtle" rounded="md" mt={3} data-testid="ai-match-inactive">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Description fontSize="sm">It has no effect yet. {aiMatch.inactiveReason}</Alert.Description>
              </Alert.Content>
            </Alert.Root>
          ) : null}
        </Card.Body>
      </Card.Root>

      {current ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              Edit description: {current.name}
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4}>
              <Field label="Description" helperText={`${draft.length} / ${MAX_LENGTH} characters. This is what the AI reads to decide whether a project fits this profile.`}>
                <Textarea
                  rows={9}
                  value={draft}
                  maxLength={MAX_LENGTH}
                  onChange={(e) => setDraft(e.target.value)}
                  aria-label="Profile description"
                  bg="bg.panel"
                />
              </Field>
              {current.customised ? (
                <Stack gap={1}>
                  <Text fontSize="xs" fontWeight="medium" color="fg.muted">
                    Freelancer&apos;s description
                  </Text>
                  <Text fontSize="sm" color="fg.muted" whiteSpace="pre-wrap">
                    {current.defaultDescription || "Freelancer has no description for this profile."}
                  </Text>
                </Stack>
              ) : null}
            </Stack>
          </Card.Body>
          <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack gap={2} flexWrap="wrap">
              <Button size="sm" colorPalette="brand" loading={saving} onClick={() => void save(draft)}>
                Save description
              </Button>
              <Button size="sm" variant="outline" disabled={saving || !current.customised} onClick={() => void save(null)}>
                Use Freelancer description
              </Button>
              <Button size="sm" variant="ghost" disabled={saving} onClick={stopEdit}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      {loading && !overview ? (
        <TableSkeleton rows={4} />
      ) : profiles.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuIdCard />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No profiles synced</EmptyState.Title>
                <EmptyState.Description fontSize="sm">Click Refresh Profiles to read your general profile and sub-profiles from Freelancer.</EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs">
          <Table.Root size="md">
            <Table.Header bg="bg.subtle">
              <Table.Row>
                <Table.ColumnHeader fontSize="sm" fontWeight="semibold">
                  Title
                </Table.ColumnHeader>
                <Table.ColumnHeader w="190px" fontSize="sm" fontWeight="semibold">
                  Actions
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {profiles.map((p) => (
                <Table.Row key={p.id} data-testid="ai-match-row">
                  <Table.Cell verticalAlign="middle">
                    <HStack gap={2} flexWrap="wrap">
                      <Text fontWeight="medium" color="fg">
                        {p.name}
                      </Text>
                      {p.customised ? (
                        <Badge size="sm" variant="subtle" colorPalette="brand">
                          Customised
                        </Badge>
                      ) : null}
                    </HStack>
                  </Table.Cell>
                  <Table.Cell verticalAlign="middle">
                    <Button size="xs" colorPalette="brand" onClick={() => startEdit(p)}>
                      <LuPencil size={12} />
                      Edit Description
                    </Button>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      )}
    </Stack>
  );
}
