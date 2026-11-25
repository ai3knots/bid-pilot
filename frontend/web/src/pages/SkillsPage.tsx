import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill } from "@/api/types";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toaster } from "@/components/ui/toaster";

interface CatalogSkill {
  skillId: number;
  name: string;
  inAccount: "included" | "excluded" | null;
}

export function SkillsPage() {
  const { accountId, account, reload: reloadAccount } = useAccount();
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [q, setQ] = useState("");
  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [showExcluded, setShowExcluded] = useState(true);
  const [savingSearchFlag, setSavingSearchFlag] = useState(false);
  const [minType, setMinType] = useState<"N" | "P">("N");
  const [minValue, setMinValue] = useState(1);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState<null | boolean>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<AccountSkill[]>(`/accounts/${accountId}/skills`);
    setSkills(data);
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
    try {
      const { data } = await api<CatalogSkill[]>(`/accounts/${accountId}/skills/catalog?q=${encodeURIComponent(q)}`);
      setCatalog(data);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Catalog search failed", type: "error" });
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

  const toggleSearchVisibility = async (checked: boolean) => {
    if (accountId == null) return;
    setSavingSearchFlag(true);
    try {
      await api(`/accounts/${accountId}`, { method: "PATCH", json: { showExcludedSkillsInSearch: checked } });
      await reloadAccount();
      toaster.create({ title: checked ? "Excluded-skill projects shown in Search Projects (red)" : "Excluded-skill projects hidden from Search Projects", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not update preference", type: "error" });
    } finally {
      setSavingSearchFlag(false);
    }
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <div className="bp-skills-page">
      <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginBottom: "0.75rem" }}>
        <Button asChild size="sm" variant="outline">
          <Link to="/settings/skill-sets">Skill Sets</Link>
        </Button>
        <Button size="sm" colorPalette="blue" loading={syncing} onClick={() => void sync()}>
          Sync Skills
        </Button>
      </div>

      <SettingsCard
        title="Included Skills"
        submitLabel="Save matching rules"
        submitting={saving}
        onSubmit={() => void saveIncluded()}
        footerLeft={
          <HStack>
            <Button size="sm" colorPalette="green" loading={bulkBusy} onClick={() => setConfirmBulk(true)}>
              Enable all
            </Button>
            <Button size="sm" colorPalette="red" loading={bulkBusy} onClick={() => setConfirmBulk(false)}>
              Disable all
            </Button>
            <Button size="sm" variant="outline" onClick={() => void resetPriority()}>
              Reset priority
            </Button>
          </HStack>
        }
      >
        <SettingsNotice>
          Select skills BidPilot should match. Sync refreshes from Freelancer. Enabled: {included.filter((s) => s.enabled).length} /{" "}
          {included.length || 0}. Use ▲/▼ to set bid priority order.
        </SettingsNotice>

        <div className="bp-settings-form-grid bp-settings-form-grid--2" style={{ marginBottom: "1rem" }}>
          <div className="bp-settings-field">
            <label htmlFor="min-skills-type">Minimum matching skills</label>
            <select id="min-skills-type" aria-label="Minimum skills type" value={minType} onChange={(e) => setMinType(e.target.value as "N" | "P")}>
              <option value="N">Quantity</option>
              <option value="P">Percentage</option>
            </select>
          </div>
          <div className="bp-settings-field">
            <label htmlFor="min-skills-value">{minType === "N" ? "Minimum count" : "Minimum percent"}</label>
            <input
              id="min-skills-value"
              aria-label="Minimum skills value"
              type="number"
              min={minType === "N" ? 1 : 0}
              max={minType === "P" ? 100 : 50}
              value={minValue}
              onChange={(e) => setMinValue(Number(e.target.value))}
            />
          </div>
        </div>

        {prioritized.length === 0 ? (
          <Text color="fg.muted">No included skills yet — sync from Freelancer.</Text>
        ) : (
          <div className="bp-skill-grid">
            {prioritized.map((s, i) => (
              <div key={s.skillId} className="bp-skill-item" data-testid="skill-row">
                <button
                  type="button"
                  className={`bp-skill-plus ${s.enabled ? "" : "bp-skill-plus--off"}`}
                  aria-label={`${s.enabled ? "Disable" : "Enable"} ${s.name}`}
                  onClick={() => void setEnabled(s.skillId, !s.enabled)}
                >
                  {s.enabled ? "✓" : "+"}
                </button>
                <span>{s.name}</span>
                <HStack gap={0} ml="auto">
                  <Button size="xs" variant="ghost" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => void movePriority(s.skillId, "up")}>
                    ▲
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Move ${s.name} down`}
                    disabled={i === prioritized.length - 1}
                    onClick={() => void movePriority(s.skillId, "down")}
                  >
                    ▼
                  </Button>
                  <Button size="xs" variant="ghost" colorPalette="red" onClick={() => void setState(s.skillId, "excluded")}>
                    Exclude
                  </Button>
                </HStack>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      <div style={{ height: "1rem" }} />

      <SettingsCard title="Excluded Skills">
        <SettingsNotice>Excluded skills are always ignored by autobidding.</SettingsNotice>
        <label className="bp-settings-field" style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.5rem" }}>
          <input
            type="checkbox"
            checked={account?.showExcludedSkillsInSearch ?? false}
            disabled={savingSearchFlag}
            onChange={(e) => void toggleSearchVisibility(e.target.checked)}
            aria-label="Show excluded-skill projects in Search Projects"
          />
          Show projects with excluded skills in Search Projects (highlighted in red)
        </label>
        <label className="bp-settings-field" style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.75rem" }}>
          <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} aria-label="Show excluded skills" />
          Show excluded skills list below
        </label>

        {showExcluded && (
          <>
            <HStack mb={3}>
              <Input aria-label="Skill catalog search" placeholder="Search catalog to exclude…" value={q} onChange={(e) => setQ(e.target.value)} />
              <Button size="sm" variant="outline" onClick={() => void searchCatalog()}>
                Search
              </Button>
            </HStack>
            {catalog.length > 0 && (
              <div className="bp-skill-grid" style={{ marginBottom: "1rem" }}>
                {catalog.map((c) => (
                  <div key={c.skillId} className="bp-skill-item">
                    <button type="button" className="bp-skill-plus bp-skill-plus--off" aria-label={`Exclude ${c.name}`} onClick={() => void addExcluded(c)}>
                      +
                    </button>
                    <span>{c.name}</span>
                  </div>
                ))}
              </div>
            )}
            {excluded.length === 0 ? (
              <Text color="fg.muted" fontSize="sm">
                No excluded skills.
              </Text>
            ) : (
              <div className="bp-skill-grid">
                {excluded.map((s) => (
                  <div key={s.skillId} className="bp-skill-item">
                    <span className="bp-tag-chip">{s.name}</span>
                    <Button size="xs" variant="ghost" ml="auto" onClick={() => void setState(s.skillId, "included")}>
                      Include
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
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
    </div>
  );
}
