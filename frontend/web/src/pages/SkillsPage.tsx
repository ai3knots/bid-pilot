import {
  Badge,
  Button,
  EmptyState,
  HStack,
  IconButton,
  Input,
  InputGroup,
  SegmentGroup,
  SimpleGrid,
  Stack,
  Tag,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuChevronDown, LuChevronUp, LuPlus, LuRefreshCw, LuSearch, LuSparkles, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { AppNativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { toaster } from "@/components/ui/toaster";
import { useSkillSets } from "@/hooks/useSkillSets";

interface CatalogSkill {
  skillId: number;
  name: string;
  inAccount: "included" | "excluded" | null;
}

export function SkillsPage() {
  const { accountId, account, reload: reloadAccount } = useAccount();
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [showAddExcluded, setShowAddExcluded] = useState(false);
  const [savingSearchFlag, setSavingSearchFlag] = useState(false);
  const [minType, setMinType] = useState<"N" | "P">("N");
  const [minValue, setMinValue] = useState(1);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState<null | boolean>(null);
  const skillSets = useSkillSets(accountId);
  const [setChoice, setSetChoice] = useState("");
  const [setBusy, setSetBusy] = useState(false);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const { data } = await api<AccountSkill[]>(`/accounts/${accountId}/skills`);
      setSkills(data);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  useEffect(() => {
    if (accountId == null) return;
    void api<{ minMatchingSkills: number; minMatchRatio: number }>(`/accounts/${accountId}/filters/bid`)
      .then(({ data }) => {
        if (data.minMatchRatio > 0) {
          setMinType("P");
          setMinValue(Math.round(data.minMatchRatio * 100));
        } else {
          setMinType("N");
          setMinValue(data.minMatchingSkills);
        }
      })
      .catch(() => undefined);
  }, [accountId]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);
  const excluded = useMemo(() => skills.filter((s) => s.state === "excluded"), [skills]);
  const prioritized = useMemo(() => {
    const withP = included.filter((s) => s.priority != null).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    const without = included.filter((s) => s.priority == null);
    return [...withP, ...without];
  }, [included]);

  const sync = async () => {
    if (accountId == null) return;
    setSyncing(true);
    try {
      await api(`/accounts/${accountId}/skills/sync`, { method: "POST", json: {} });
      await load();
      toaster.create({ title: "Skills synced", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Sync failed", type: "error" });
    } finally {
      setSyncing(false);
    }
  };

  const setEnabled = async (skillId: number, enabled: boolean) => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/skills/${skillId}`, { method: "PATCH", json: { enabled } });
      setSkills((prev) => prev.map((s) => (s.skillId === skillId ? { ...s, enabled } : s)));
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Update failed", type: "error" });
    }
  };

  const setState = async (skillId: number, state: "included" | "excluded") => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/skills/${skillId}`, { method: "PATCH", json: { state } });
      await load();
      toaster.create({ title: state === "included" ? "Skill included" : "Skill excluded", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Update failed", type: "error" });
    }
  };

  const setAllIncluded = async (enabled: boolean) => {
    if (accountId == null || !included.length) return;
    setBulkBusy(true);
    try {
      await api(`/accounts/${accountId}/skills`, {
        method: "PATCH",
        json: { skillIds: included.map((s) => s.skillId), enabled },
      });
      await load();
      toaster.create({ title: enabled ? "All included skills enabled" : "All included skills disabled", type: "success" });
      setConfirmBulk(null);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Bulk update failed", type: "error" });
    } finally {
      setBulkBusy(false);
    }
  };

  /** Turns every included skill of a skill set on or off in one call. Skills the set holds that the account no longer includes are left out. */
  const setSkillSetEnabled = async (enabled: boolean) => {
    const set = skillSets.find((x) => String(x.id) === setChoice);
    if (accountId == null || !set) return;
    const includedIds = new Set(included.map((s) => s.skillId));
    const ids = set.skills.map((x) => x.skillId).filter((id) => includedIds.has(id));
    if (!ids.length) {
      toaster.create({ title: `None of the skills in ${set.name} are included skills`, type: "warning" });
      return;
    }
    setSetBusy(true);
    try {
      await api(`/accounts/${accountId}/skills`, { method: "PATCH", json: { skillIds: ids, enabled } });
      await load();
      toaster.create({ title: `${enabled ? "Enabled" : "Disabled"} ${ids.length} skills from ${set.name}`, type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Update failed", type: "error" });
    } finally {
      setSetBusy(false);
    }
  };

  const movePriority = async (skillId: number, direction: "up" | "down") => {
    if (accountId == null) return;
    const order = prioritized.map((s) => s.skillId);
    const idx = order.indexOf(skillId);
    if (idx < 0) return;
    const swap = direction === "up" ? idx - 1 : idx + 1;
    if (swap < 0 || swap >= order.length) return;
    const next = [...order];
    [next[idx], next[swap]] = [next[swap]!, next[idx]!];
    try {
      await api(`/accounts/${accountId}/skills/priority`, { method: "PUT", json: { skillIds: next } });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Priority update failed", type: "error" });
    }
  };

  const resetPriority = async () => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/skills/priority`, { method: "DELETE" });
      await load();
      toaster.create({ title: "Priority reset", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Reset failed", type: "error" });
    }
  };

  const saveIncluded = async () => {
    if (accountId == null) return;
    setSaving(true);
    try {
      await api(`/accounts/${accountId}/filters/bid`, {
        method: "PATCH",
        json: {
          minMatchingSkills: minType === "N" ? Math.max(1, minValue) : 1,
          minMatchRatio: minType === "P" ? Math.min(1, Math.max(0, minValue / 100)) : 0,
        },
      });
      toaster.create({ title: "Matching rules saved", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const searchCatalog = async () => {
    if (accountId == null || q.trim().length < 2) {
      toaster.create({ title: "Type at least 2 characters", type: "warning" });
      return;
    }
    setSearchingCatalog(true);
    try {
      const { data } = await api<CatalogSkill[]>(`/accounts/${accountId}/skills/catalog?q=${encodeURIComponent(q)}`);
      setCatalog(data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Catalog search failed", type: "error" });
    } finally {
      setSearchingCatalog(false);
    }
  };

  const addExcluded = async (skill: CatalogSkill) => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/skills`, { method: "POST", json: { skillId: skill.skillId, name: skill.name, state: "excluded" } });
      await load();
      toaster.create({ title: `Excluded ${skill.name}`, type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not add skill", type: "error" });
    }
  };

  const removeExcluded = async (skill: AccountSkill) => {
    if (accountId == null) return;
    try {
      if (skill.source === "profile") {
        await api(`/accounts/${accountId}/skills/${skill.skillId}`, {
          method: "PATCH",
          json: { state: "included", enabled: false },
        });
      } else {
        await api(`/accounts/${accountId}/skills/${skill.skillId}`, { method: "DELETE" });
      }
      await load();
      toaster.create({ title: `Removed ${skill.name} from excluded skills`, type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not remove skill", type: "error" });
    }
  };

  const toggleSearchVisibility = async (checked: boolean) => {
    if (accountId == null) return;
    setSavingSearchFlag(true);
    try {
      await api(`/accounts/${accountId}`, { method: "PATCH", json: { showExcludedSkillsInSearch: checked } });
      await reloadAccount();
      toaster.create({
        title: checked
          ? "Excluded-skill projects shown in Search Projects (red)"
          : "Excluded-skill projects hidden from Search Projects",
        type: "success",
      });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not update preference", type: "error" });
    } finally {
      setSavingSearchFlag(false);
    }
  };

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Skills"
        actions={
          <Button size="sm" colorPalette="brand" loading={syncing} onClick={() => void sync()}>
            <LuRefreshCw size={14} />
            Sync Skills
          </Button>
        }
      />

      <SettingsCard
        title="Included Skills"
        submitLabel="Save matching rules"
        submitting={saving}
        onSubmit={() => void saveIncluded()}
        footerLeft={
          <HStack gap={2} flexWrap="wrap">
            <Button size="xs" variant="subtle" colorPalette="green" loading={bulkBusy} onClick={() => setConfirmBulk(true)}>
              Enable all
            </Button>
            <Button size="xs" variant="subtle" colorPalette="red" loading={bulkBusy} onClick={() => setConfirmBulk(false)}>
              Disable all
            </Button>
            <Button size="xs" variant="outline" onClick={() => void resetPriority()}>
              Reset priority
            </Button>
          </HStack>
        }
      >
        <Stack gap={4}>
          <SettingsNotice>
            Select skills BidPilot should match. Sync refreshes from Freelancer. Enabled:{" "}
            {included.filter((s) => s.enabled).length} / {included.length || 0}. Use priority arrows to control tie-break order.
          </SettingsNotice>

          {skillSets.length > 0 ? (
            <HStack gap={2} flexWrap="wrap" align="center" data-testid="skill-set-bulk">
              <AppNativeSelect aria-label="Skill set" value={setChoice} onChange={(e) => setSetChoice(e.target.value)} maxW="320px">
                <option value="">Choose a skill set</option>
                {skillSets.map((x) => {
                  const includedIds = new Set(included.map((i) => i.skillId));
                  return (
                    <option key={x.id} value={String(x.id)}>
                      {x.name} ({x.skills.filter((k) => includedIds.has(k.skillId)).length})
                    </option>
                  );
                })}
              </AppNativeSelect>
              <Button size="xs" variant="subtle" colorPalette="green" disabled={!setChoice} loading={setBusy} onClick={() => void setSkillSetEnabled(true)}>
                Enable its skills
              </Button>
              <Button size="xs" variant="subtle" colorPalette="red" disabled={!setChoice} loading={setBusy} onClick={() => void setSkillSetEnabled(false)}>
                Disable its skills
              </Button>
            </HStack>
          ) : null}

          <Field
            label="Minimum matching skills"
            helperText={
              minType === "N"
                ? "Project must include at least this many of your enabled skills."
                : "At least this percentage of the project's skills must match your enabled skills."
            }
          >
            <HStack gap={2.5} flexWrap="wrap" align="center">
              <SegmentGroup.Root
                size="sm"
                colorPalette="brand"
                value={minType}
                onValueChange={(d) => {
                  if (d.value === "N" || d.value === "P") {
                    setMinType(d.value);
                    setMinValue(d.value === "N" ? Math.max(1, minValue) : Math.min(100, minValue));
                  }
                }}
                w="fit-content"
              >
                <SegmentGroup.Indicator />
                <SegmentGroup.Item value="N" cursor="pointer">
                  <SegmentGroup.ItemText>Quantity</SegmentGroup.ItemText>
                  <SegmentGroup.ItemHiddenInput aria-label="Minimum skills type Quantity" />
                </SegmentGroup.Item>
                <SegmentGroup.Item value="P" cursor="pointer">
                  <SegmentGroup.ItemText>Percentage</SegmentGroup.ItemText>
                  <SegmentGroup.ItemHiddenInput aria-label="Minimum skills type Percentage" />
                </SegmentGroup.Item>
              </SegmentGroup.Root>
              <UnitNumberInput
                id="min-skills-value"
                aria-label="Minimum skills value"
                w="145px"
                min={minType === "N" ? 1 : 0}
                max={minType === "P" ? 100 : 50}
                value={minValue}
                unit={minType === "P" ? "%" : "skills"}
                onValueChange={(v) => setMinValue(v ?? (minType === "N" ? 1 : 0))}
              />
            </HStack>
          </Field>

          {loading && prioritized.length === 0 ? (
            <CardSkeleton count={2} />
          ) : prioritized.length === 0 ? (
            <EmptyState.Root py={4}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuSparkles />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="sm">No included skills yet</EmptyState.Title>
                <EmptyState.Description fontSize="xs">
                  Click Sync Skills above to import your Freelancer profile skills.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          ) : (
            <SimpleGrid columns={{ base: 1, xl: 2 }} gap={2.5}>
              {prioritized.map((s, i) => (
                <HStack
                  key={s.skillId}
                  data-testid="skill-row"
                  justify="space-between"
                  gap={2}
                  px={3}
                  py={2}
                  rounded="md"
                  borderWidth="1px"
                  borderColor={s.enabled ? "brand.300" : "border.muted"}
                  bg={s.enabled ? "brand.subtle" : "bg.panel"}
                >
                  <HStack gap={2.5} minW="0" flex="1">
                    <Switch
                      checked={s.enabled}
                      onCheckedChange={(next) => void setEnabled(s.skillId, next)}
                      aria-label={`${s.enabled ? "Disable" : "Enable"} ${s.name}`}
                    />
                    <Text fontSize="sm" fontWeight="medium" color="fg" truncate>
                      {s.name}
                    </Text>
                    {s.priority != null ? (
                      <Badge size="xs" variant="outline" className="tabular-nums">
                        #{s.priority}
                      </Badge>
                    ) : null}
                  </HStack>
                  <HStack gap={1} flexShrink={0}>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      aria-label={`Move ${s.name} up`}
                      disabled={i === 0}
                      onClick={() => void movePriority(s.skillId, "up")}
                    >
                      <LuChevronUp size={14} />
                    </IconButton>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      aria-label={`Move ${s.name} down`}
                      disabled={i === prioritized.length - 1}
                      onClick={() => void movePriority(s.skillId, "down")}
                    >
                      <LuChevronDown size={14} />
                    </IconButton>
                    <Button
                      size="xs"
                      variant="ghost"
                      colorPalette="red"
                      onClick={() => void setState(s.skillId, "excluded")}
                    >
                      Exclude
                    </Button>
                  </HStack>
                </HStack>
              ))}
            </SimpleGrid>
          )}
        </Stack>
      </SettingsCard>

      <SettingsCard
        title="Excluded Skills"
        footerLeft={
          <Button
            size="xs"
            variant={showAddExcluded ? "outline" : "solid"}
            colorPalette="brand"
            onClick={() => {
              setShowAddExcluded((prev) => !prev);
              if (showAddExcluded) {
                setQ("");
                setCatalog([]);
              }
            }}
          >
            {showAddExcluded ? (
              "Cancel"
            ) : (
              <>
                <LuPlus size={13} />
                Add Excluded Skill
              </>
            )}
          </Button>
        }
      >
        <Stack gap={4}>
          <SettingsNotice>Excluded skills are always ignored by autobidding.</SettingsNotice>

          <Switch
            checked={account?.showExcludedSkillsInSearch ?? false}
            disabled={savingSearchFlag}
            onCheckedChange={(checked) => void toggleSearchVisibility(checked)}
            aria-label="Show excluded-skill projects in Search Projects"
          >
            <Text fontSize="sm">
              Show projects with excluded skills in Search Projects (highlighted in red)
            </Text>
          </Switch>

          {showAddExcluded ? (
            <Stack gap={3} p={4} rounded="md" borderWidth="1px" borderColor="border" bg="bg.subtle">
              <HStack gap={2} flexWrap="wrap">
                <InputGroup flex="1" maxW="340px" startElement={<LuSearch size={14} />}>
                  <Input
                    size="sm"
                    aria-label="Skill catalog search"
                    placeholder="Search catalog to exclude…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    bg="bg.panel"
                  />
                </InputGroup>
                <Button size="sm" colorPalette="brand" loading={searchingCatalog} onClick={() => void searchCatalog()}>
                  Search
                </Button>
              </HStack>

              {catalog.length > 0 ? (
                <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap={2}>
                  {catalog.map((c) => (
                    <HStack
                      key={c.skillId}
                      justify="space-between"
                      px={3}
                      py={2}
                      rounded="md"
                      borderWidth="1px"
                      borderColor="border.muted"
                      bg="bg.panel"
                    >
                      <Text fontSize="sm" truncate>
                        {c.name}
                      </Text>
                      <IconButton
                        size="xs"
                        variant="outline"
                        colorPalette="red"
                        aria-label={`Exclude ${c.name}`}
                        onClick={() => void addExcluded(c)}
                      >
                        <LuPlus size={13} />
                      </IconButton>
                    </HStack>
                  ))}
                </SimpleGrid>
              ) : null}
            </Stack>
          ) : null}

          {excluded.length === 0 ? (
            <Text color="fg.muted" fontSize="sm">
              No excluded skills.
            </Text>
          ) : (
            <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap={2}>
              {excluded.map((s) => (
                <HStack
                  key={s.skillId}
                  justify="space-between"
                  px={3}
                  py={2}
                  rounded="md"
                  borderWidth="1px"
                  borderColor="red.200"
                  bg="red.50"
                >
                  <Tag.Root size="sm" variant="subtle" colorPalette="red">
                    <Tag.Label>{s.name}</Tag.Label>
                  </Tag.Root>
                  <Button
                    size="xs"
                    variant="ghost"
                    colorPalette="red"
                    aria-label={`Remove ${s.name}`}
                    onClick={() => void removeExcluded(s)}
                  >
                    <LuTrash2 size={13} />
                    Remove
                  </Button>
                </HStack>
              ))}
            </SimpleGrid>
          )}
        </Stack>
      </SettingsCard>

      <ConfirmDialog
        open={confirmBulk != null}
        title={confirmBulk ? "Enable all included skills?" : "Disable all included skills?"}
        description="This updates every included skill on this account."
        confirmLabel={confirmBulk ? "Enable all" : "Disable all"}
        tone={confirmBulk ? "primary" : "danger"}
        loading={bulkBusy}
        onCancel={() => setConfirmBulk(null)}
        onConfirm={() => confirmBulk != null && void setAllIncluded(confirmBulk)}
      />
    </Stack>
  );
}
