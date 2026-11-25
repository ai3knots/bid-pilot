import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, SkillSet } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function SkillSetsPage() {
  const { accountId } = useAccount();
  const [sets, setSets] = useState<SkillSet[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [name, setName] = useState("");
  const [skillIds, setSkillIds] = useState<number[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [ss, sk] = await Promise.all([
      api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100&q=${encodeURIComponent(q.trim())}`),
      api<AccountSkill[]>(`/accounts/${accountId}/skills`),
    ]);
    setSets(ss.data);
    setSkills(sk.data);
  }, [accountId, q]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);

  const resetForm = () => {
    setName("");
    setSkillIds([]);
    setEditingId(null);
  };

  const startEdit = (set: SkillSet) => {
    setEditingId(set.id);
    setName(set.name);
    setSkillIds(set.skills.map((s) => s.skillId));
  };

  const save = async () => {
    if (accountId == null) return;
    if (!name.trim() || !skillIds.length) {
      toaster.create({ title: "Name and at least one included skill are required", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      if (editingId != null) {
        await api(`/accounts/${accountId}/skill-sets/${editingId}`, { method: "PUT", json: { name: name.trim(), skillIds } });
        toaster.create({ title: "Skill set updated", type: "success" });
      } else {
        await api(`/accounts/${accountId}/skill-sets`, { method: "POST", json: { name: name.trim(), skillIds } });
        toaster.create({ title: "Skill set created", type: "success" });
      }
      resetForm();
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
      await api(`/accounts/${accountId}/skill-sets/${deleteId}`, { method: "DELETE" });
      toaster.create({ title: "Skill set deleted", type: "success" });
      if (editingId === deleteId) resetForm();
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
      <PageHeader title="Skill Sets" description="Named groups of included skills for quick selection on templates." />

      <Surface mb={4}>
        <HStack mb={3} gap={2}>
          <Input aria-label="Search skill sets" placeholder="Search sets…" value={q} onChange={(e) => setQ(e.target.value)} maxW="280px" />
        </HStack>
        <Text fontWeight="600" mb={2}>
          {editingId != null ? "Edit skill set" : "New skill set"}
        </Text>
        <Input aria-label="Skill set name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Set name" mb={3} maxW="md" />
        <SkillMultiSelect skills={included} value={skillIds} onChange={setSkillIds} />
        <HStack mt={3} gap={2}>
          <Button colorPalette="teal" loading={busy} onClick={() => void save()}>
            {editingId != null ? "Update" : "Create"}
          </Button>
          {editingId != null && (
            <Button variant="outline" onClick={resetForm} disabled={busy}>
              Cancel edit
            </Button>
          )}
        </HStack>
      </Surface>

      {sets.length === 0 && <Text color="fg.muted">No skill sets yet. Create one above.</Text>}
      {sets.map((s) => (
        <Surface key={s.id} mb={2} data-testid="skill-set-row">
          <HStack justify="space-between" align="flex-start" flexWrap="wrap" gap={2}>
            <div>
              <Text fontWeight="600">
                {s.name} ({s.skills.length} skills)
              </Text>
              <Text fontSize="sm" color="fg.muted">
                {s.skills.map((x) => x.name).join(", ") || "Empty"}
              </Text>
            </div>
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

      <ConfirmDialog
        open={deleteId != null}
        title="Delete skill set?"
        description="This only removes the group. Your skills and templates stay intact."
        confirmLabel="Delete"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
