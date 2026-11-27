import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  InputGroup,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuLayers, LuPencil, LuPlus, LuSearch, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, SkillSet } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { toaster } from "@/components/ui/toaster";

export function SkillSetsPage() {
  const { accountId } = useAccount();
  const [sets, setSets] = useState<SkillSet[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [name, setName] = useState("");
  const [skillIds, setSkillIds] = useState<number[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const [ss, sk] = await Promise.all([
        api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100&q=${encodeURIComponent(q.trim())}`),
        api<AccountSkill[]>(`/accounts/${accountId}/skills`),
      ]);
      setSets(ss.data);
      setSkills(sk.data);
    } finally {
      setLoading(false);
    }
  }, [accountId, q]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);

  const resetForm = () => {
    setName("");
    setSkillIds([]);
    setEditingId(null);
    setFormOpen(false);
  };

  const startEdit = (set: SkillSet) => {
    setEditingId(set.id);
    setName(set.name);
    setSkillIds(set.skills.map((s) => s.skillId));
    setFormOpen(true);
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

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  const openNew = () => {
    setEditingId(null);
    setName("");
    setSkillIds([]);
    setFormOpen(true);
  };

  return (
    <Stack gap={4}>
      <PageHeader
        title="Skill Sets"
        actions={
          <HStack gap={2} flexWrap="wrap">
            <InputGroup maxW="240px" startElement={<LuSearch size={14} />}>
              <Input
                aria-label="Search skill sets"
                size="sm"
                placeholder="Search sets…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                bg="bg.panel"
              />
            </InputGroup>
            {!formOpen ? (
              <Button size="sm" colorPalette="brand" onClick={openNew}>
                <LuPlus size={14} />
                Add Skill Set
              </Button>
            ) : null}
          </HStack>
        }
      />

      {formOpen || editingId != null ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              {editingId != null ? "Edit skill set" : "New skill set"}
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4}>
              <Field label="Set name" maxW="md">
                <Input
                  aria-label="Skill set name"
                  size="sm"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Full-stack React + Node"
                  bg="bg.panel"
                />
              </Field>
              <SkillMultiSelect skills={included} value={skillIds} onChange={setSkillIds} />
            </Stack>
          </Card.Body>
          <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack gap={2}>
              <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void save()}>
                {editingId != null ? "Update" : "Create"}
              </Button>
              <Button size="sm" variant="outline" onClick={resetForm} disabled={busy}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      {loading && sets.length === 0 ? (
        <CardSkeleton count={2} />
      ) : sets.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuLayers />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No skill sets yet</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Group frequently used skills to apply them in one click on templates.
                </EmptyState.Description>
                {!formOpen ? (
                  <Button size="sm" colorPalette="brand" onClick={openNew}>
                    <LuPlus size={14} />
                    Add Skill Set
                  </Button>
                ) : null}
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Stack gap={2.5}>
          {sets.map((s) => (
            <Card.Root key={s.id} data-testid="skill-set-row" variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <HStack justify="space-between" align="flex-start" flexWrap="wrap" gap={3}>
                  <Stack gap={1} minW="0" flex="1">
                    <HStack gap={2} flexWrap="wrap">
                      <Text fontSize="sm" fontWeight="semibold" color="fg">
                        {s.name}
                      </Text>
                      <Badge size="xs" variant="subtle" colorPalette="brand" className="tabular-nums">
                        {s.skills.length} skills
                      </Badge>
                    </HStack>
                    <Text fontSize="xs" color="fg.muted">
                      {s.skills.map((x) => x.name).join(", ") || "Empty"}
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
        title="Delete skill set?"
        description="This only removes the group. Your skills and templates stay intact."
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Stack>
  );
}
