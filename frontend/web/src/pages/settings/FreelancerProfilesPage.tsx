import { Badge, Button, Card, EmptyState, Stack, Table, Text, Wrap } from "@chakra-ui/react";
import { LuIdCard, LuRefreshCw } from "react-icons/lu";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { TableSkeleton } from "@/components/ui/loading-skeleton";
import { useProfiles } from "@/hooks/useProfiles";

const SKILLS_SHOWN = 8;

export function FreelancerProfilesPage() {
  const { accountId, overview, loading, syncing, sync } = useProfiles();
  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const subProfiles = (overview?.profiles ?? []).filter((p) => p.kind === "sub");

  return (
    <Stack gap={4} data-testid="freelancer-profiles-page">
      <PageHeader
        title="Freelancer Profiles"
        actions={
          <Button size="sm" colorPalette="brand" loading={syncing} onClick={() => void sync()}>
            <LuRefreshCw size={14} />
            Refresh Profiles
          </Button>
        }
      />

      <SettingsNotice>
        This section shows only the synced sub-profiles of this Freelancer account. Click Refresh Profiles to sync them. Bids placed on projects that have any of a profile&apos;s skills are
        linked to that profile. If a skill is on more than one profile, the profile that comes first alphabetically is used.
      </SettingsNotice>

      {loading && !overview ? (
        <TableSkeleton rows={4} />
      ) : subProfiles.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuIdCard />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No sub-profiles synced</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Click Refresh Profiles to read them from your Freelancer account. Bids are not linked to a profile until then.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" bg="bg.panel" shadow="xs">
          <Table.Root size="md">
            <Table.Header bg="bg.subtle">
              <Table.Row>
                <Table.ColumnHeader minW="180px" fontSize="sm" fontWeight="semibold">
                  Profile
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="320px" fontSize="sm" fontWeight="semibold">
                  Skills
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {subProfiles.map((p) => (
                <Table.Row key={p.id} data-testid="profile-row">
                  <Table.Cell verticalAlign="top" fontWeight="medium" color="fg">
                    {p.name}
                  </Table.Cell>
                  <Table.Cell verticalAlign="top">
                    {p.skills.length === 0 ? (
                      <Text fontSize="sm" color="fg.muted">
                        No skills selected
                      </Text>
                    ) : (
                      <Wrap gap={1.5}>
                        {p.skills.slice(0, SKILLS_SHOWN).map((s) => (
                          <Badge key={s.id} size="sm" variant="subtle" colorPalette="brand">
                            {s.name}
                          </Badge>
                        ))}
                        {p.skills.length > SKILLS_SHOWN ? (
                          <Badge size="sm" variant="outline" title={p.skills.slice(SKILLS_SHOWN).map((s) => s.name).join(", ")}>
                            +{p.skills.length - SKILLS_SHOWN} more
                          </Badge>
                        ) : null}
                      </Wrap>
                    )}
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
