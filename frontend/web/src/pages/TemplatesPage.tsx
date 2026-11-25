import { Button, HStack, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, BidTemplate, SkillSet, TemplateCategory } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { insertAtCursor, WildcardChips } from "@/components/templates/WildcardChips";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Surface } from "@/components/ui/surface";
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
  const [filterCategoryId, setFilterCategoryId] = useState<number | "">("");
  const [previewSkillId, setPreviewSkillId] = useState<number | "">("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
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
  };

  const startEdit = (t: BidTemplate) => {
    setEditingId(t.id);
    setContent(t.content);
    setSkillIds(t.skillIds);
    setCategoryId(t.categoryId);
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

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <>
      <PageHeader
        title="Templates"
        description="Basic proposal fragments assembled by category and skill."
        actions={
          <HStack flexWrap="wrap">
            <Button asChild size="sm" variant="outline">
              <Link to="/settings/template-categories">Categories</Link>
            </Button>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void ensureDefaults()}>
              Ensure defaults
            </Button>
          </HStack>
        }
      />

      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          {editingId != null ? "Edit template" : "New template"}
        </Text>
        <label className="text-sm font-medium">
          Category
          <select
            aria-label="Template category"
            className="bp-native-select"
            style={{ display: "block", marginTop: 4, maxWidth: 280 }}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">Select…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <WildcardChips onInsert={insertWildcard} />
        <Textarea
          ref={textareaRef}
          mt={2}
          rows={5}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Hi {{owner_first_name}}, …"
          aria-label="Template content"
        />
        <Text fontSize="sm" fontWeight="600" mt={3} mb={1}>
          Skills
        </Text>
        <SkillMultiSelect skills={included} skillSets={skillSets} value={skillIds} onChange={setSkillIds} />
        <HStack mt={3} gap={2}>
          <Button colorPalette="teal" loading={busy} onClick={() => void save()}>
            {editingId != null ? "Update template" : "Create template"}
          </Button>
          {editingId != null && (
            <Button variant="outline" onClick={resetForm} disabled={busy}>
              Cancel
            </Button>
          )}
        </HStack>
      </Surface>

      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          Preview assembled proposal
        </Text>
        <HStack flexWrap="wrap" gap={2} mb={2}>
          <select
            aria-label="Preview skill"
            value={previewSkillId}
            onChange={(e) => setPreviewSkillId(e.target.value ? Number(e.target.value) : "")}
            style={{ maxWidth: 280 }}
          >
            <option value="">Skill…</option>
            {included.map((s) => (
              <option key={s.skillId} value={s.skillId}>
                {s.name}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" loading={busy} onClick={() => void runPreview()}>
            Preview
          </Button>
        </HStack>
        {preview ? (
          <Text fontSize="sm" whiteSpace="pre-wrap" className="bp-preview-box">
            {preview}
          </Text>
        ) : (
          <Text fontSize="sm" color="fg.muted">
            Preview shows how categories + matching templates assemble for one skill.
          </Text>
        )}
      </Surface>

      <HStack mb={3}>
        <Text fontSize="sm">Filter:</Text>
        <select aria-label="Filter by category" value={filterCategoryId} onChange={(e) => setFilterCategoryId(e.target.value ? Number(e.target.value) : "")}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </HStack>

      {templates.length === 0 && <Text color="fg.muted">No templates yet.</Text>}
      {templates.map((t) => (
        <Surface key={t.id} mb={2}>
          <HStack justify="space-between" mb={1} flexWrap="wrap" gap={2}>
            <Text fontSize="xs" color="fg.muted">
              {catName[t.categoryId] ?? `Category #${t.categoryId}`} · {t.skillIds.length} skills
            </Text>
            <HStack>
              <Button size="xs" variant="outline" onClick={() => startEdit(t)}>
                Edit
              </Button>
              <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(t.id)}>
                Delete
              </Button>
            </HStack>
          </HStack>
          <Text fontSize="sm" whiteSpace="pre-wrap">
            {t.content}
          </Text>
        </Surface>
      ))}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete template?"
        description="This cannot be undone."
        confirmLabel="Delete"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
