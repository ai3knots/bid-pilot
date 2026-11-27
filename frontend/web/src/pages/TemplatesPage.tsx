import {
  Badge,
  Box,
  Button,
  Card,
  EmptyState,
  HStack,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuFileText, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, BidTemplate, SkillSet, TemplateCategory } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { insertAtCursor, WildcardChips } from "@/components/templates/WildcardChips";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { AppNativeSelect } from "@/components/ui/native-select";
import { toaster } from "@/components/ui/toaster";

export function TemplatesPage() {
  const { accountId } = useAccount();
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [templates, setTemplates] = useState<BidTemplate[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [skillSets, setSkillSets] = useState<SkillSet[]>([]);
  const [categoryId, setCategoryId] = useState<number | "">("");
  const [content, setContent] = useState("");
  const [skillIds, setSkillIds] = useState<number[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [filterCategoryId, setFilterCategoryId] = useState<number | "">("");
  const [previewSkillId, setPreviewSkillId] = useState<number | "">("");
  const [preview, setPreview] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const qs = filterCategoryId ? `?categoryId=${filterCategoryId}&pageSize=100` : "?pageSize=100";
      const [c, t, sk, ss] = await Promise.all([
        api<TemplateCategory[]>(`/accounts/${accountId}/template-categories`),
        api<BidTemplate[]>(`/accounts/${accountId}/templates${qs}`),
        api<AccountSkill[]>(`/accounts/${accountId}/skills`),
        api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100`),
      ]);
      setCategories(c.data);
      setTemplates(t.data);
      setSkills(sk.data);
      setSkillSets(ss.data);
      setCategoryId((prev) => (prev === "" && c.data[0] ? c.data[0].id : prev));
      const firstIncluded = sk.data.find((s) => s.state === "included");
      setPreviewSkillId((prev) => (prev === "" && firstIncluded ? firstIncluded.skillId : prev));
    } finally {
      setLoading(false);
    }
  }, [accountId, filterCategoryId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);
  const catName = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c.name])), [categories]);

  const resetForm = () => {
    setEditingId(null);
    setContent("");
    setSkillIds([]);
    if (categories[0]) setCategoryId(categories[0].id);
    setFormOpen(false);
  };

  const openNew = () => {
    setEditingId(null);
    setContent("");
    setSkillIds([]);
    if (categories[0]) setCategoryId(categories[0].id);
    setFormOpen(true);
  };

  const startEdit = (t: BidTemplate) => {
    setEditingId(t.id);
    setContent(t.content);
    setSkillIds(t.skillIds);
    setCategoryId(t.categoryId);
    setFormOpen(true);
  };

  const insertWildcard = (token: string) => {
    const el = textareaRef.current;
    const { next, caret } = insertAtCursor(content, token, el?.selectionStart, el?.selectionEnd);
    setContent(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const ensureDefaults = async () => {
    if (accountId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/template-categories/defaults`, { method: "POST", json: {} });
      toaster.create({ title: "Default categories ready", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not ensure defaults", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (accountId == null) return;
    if (categoryId === "" || !content.trim() || !skillIds.length) {
      toaster.create({ title: "Category, content, and at least one skill are required", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const body = { categoryId, content: content.trim(), skillIds };
      if (editingId != null) {
        await api(`/accounts/${accountId}/templates/${editingId}`, { method: "PUT", json: body });
        toaster.create({ title: "Template updated", type: "success" });
      } else {
        await api(`/accounts/${accountId}/templates`, { method: "POST", json: body });
        toaster.create({ title: "Template created", type: "success" });
      }
      resetForm();
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const runPreview = async () => {
    if (accountId == null || previewSkillId === "") {
      toaster.create({ title: "Pick a skill to preview with", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const { data } = await api<{ text: string }>(`/accounts/${accountId}/templates/preview`, {
        method: "POST",
        json: { skillId: previewSkillId },
      });
      setPreview(data.text);
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Preview failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (accountId == null || deleteId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/templates/${deleteId}`, { method: "DELETE" });
      toaster.create({ title: "Template deleted", type: "success" });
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

  return (
    <Stack gap={4}>
      <PageHeader
        title="Templates"
        actions={
          <HStack flexWrap="wrap" gap={2}>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void ensureDefaults()}>
              Ensure defaults
            </Button>
            {!formOpen ? (
              <Button size="sm" colorPalette="brand" onClick={openNew}>
                <LuPlus size={14} />
                Add Template
              </Button>
            ) : null}
          </HStack>
        }
      />

      {formOpen || editingId != null ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              {editingId != null ? "Edit template" : "New template"}
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4}>
              <Field label="Category" maxW="280px">
                <AppNativeSelect
                  aria-label="Template category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}
                >
                  <option value="">Select…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </AppNativeSelect>
              </Field>

              <WildcardChips onInsert={insertWildcard} />

              <Field label="Template content">
                <Textarea
                  ref={textareaRef}
                  rows={5}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Hi {{owner_first_name}}, …"
                  aria-label="Template content"
                  bg="bg.panel"
                />
              </Field>

              <Stack gap={1.5}>
                <Text fontSize="sm" fontWeight="medium" color="fg">
                  Skills
                </Text>
                <SkillMultiSelect skills={included} skillSets={skillSets} value={skillIds} onChange={setSkillIds} />
              </Stack>
            </Stack>
          </Card.Body>
          <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack gap={2}>
              <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void save()}>
                {editingId != null ? "Update template" : "Create template"}
              </Button>
              <Button size="sm" variant="outline" onClick={resetForm} disabled={busy}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
        <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
          <Card.Title fontSize="sm" fontWeight="semibold">
            Preview assembled proposal
          </Card.Title>
        </Card.Header>
        <Card.Body p={5}>
          <Stack gap={3}>
            <HStack flexWrap="wrap" gap={2.5} align="flex-end">
              <AppNativeSelect
                aria-label="Preview skill"
                maxW="280px"
                value={previewSkillId}
                onChange={(e) => setPreviewSkillId(e.target.value ? Number(e.target.value) : "")}
              >
                <option value="">Skill…</option>
                {included.map((s) => (
                  <option key={s.skillId} value={s.skillId}>
                    {s.name}
                  </option>
                ))}
              </AppNativeSelect>
              <Button size="sm" variant="outline" loading={busy} onClick={() => void runPreview()}>
                Preview
              </Button>
            </HStack>
            {preview ? (
              <Box p={3.5} rounded="md" bg="bg.subtle" borderWidth="1px" borderColor="border.muted">
                <Text fontSize="sm" whiteSpace="pre-wrap" lineHeight="1.6">
                  {preview}
                </Text>
              </Box>
            ) : (
              <Text fontSize="sm" color="fg.muted">
                Preview shows how categories + matching templates assemble for one skill.
              </Text>
            )}
          </Stack>
        </Card.Body>
      </Card.Root>

      <HStack justify="space-between" flexWrap="wrap" gap={2}>
        <Text fontSize="sm" fontWeight="semibold" color="fg">
          Saved templates ({templates.length})
        </Text>
        <HStack gap={2} align="center">
          <Text fontSize="xs" color="fg.muted">
            Filter:
          </Text>
          <AppNativeSelect
            aria-label="Filter by category"
            w="220px"
            value={filterCategoryId}
            onChange={(e) => setFilterCategoryId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </AppNativeSelect>
        </HStack>
      </HStack>

      {loading && templates.length === 0 ? (
        <CardSkeleton count={2} />
      ) : templates.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuFileText />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No templates yet</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Create your first template above or ensure default categories first.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Stack gap={2.5}>
          {templates.map((t) => (
            <Card.Root key={t.id} variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                <Stack gap={2}>
                  <HStack justify="space-between" flexWrap="wrap" gap={2}>
                    <HStack gap={2}>
                      <Badge size="xs" variant="subtle" colorPalette="brand">
                        {catName[t.categoryId] ?? `Category #${t.categoryId}`}
                      </Badge>
                      <Badge size="xs" variant="outline" className="tabular-nums">
                        {t.skillIds.length} skills
                      </Badge>
                    </HStack>
                    <HStack gap={2}>
                      <Button size="xs" variant="outline" onClick={() => startEdit(t)}>
                        <LuPencil size={12} />
                        Edit
                      </Button>
                      <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(t.id)}>
                        <LuTrash2 size={12} />
                        Delete
                      </Button>
                    </HStack>
                  </HStack>
                  <Text fontSize="sm" whiteSpace="pre-wrap" color="fg">
                    {t.content}
                  </Text>
                </Stack>
              </Card.Body>
            </Card.Root>
          ))}
        </Stack>
      )}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete template?"
        description="This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Stack>
  );
}
