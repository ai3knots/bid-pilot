import { Button, HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, AiTemplate, SkillSet } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { insertAtCursor, WildcardChips } from "@/components/templates/WildcardChips";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function AiTemplatesPage() {
  const { accountId } = useAccount();
  const [items, setItems] = useState<AiTemplate[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [skillSets, setSkillSets] = useState<SkillSet[]>([]);
  const [kind, setKind] = useState<"individual" | "company">("individual");
  const [years, setYears] = useState(5);
  const [experience, setExperience] = useState("");
  const [closingName, setClosingName] = useState("");
  const [wordCount, setWordCount] = useState(150);
  const [portfolioRaw, setPortfolioRaw] = useState("");
  const [draft, setDraft] = useState<{ content: string; wordCount: number; portfolioLinks: string[] } | null>(null);
  const [content, setContent] = useState("");
  const [editWordCount, setEditWordCount] = useState(150);
  const [skillIds, setSkillIds] = useState<number[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [ai, sk, ss] = await Promise.all([
      api<AiTemplate[]>(`/accounts/${accountId}/ai-templates?pageSize=100`),
      api<AccountSkill[]>(`/accounts/${accountId}/skills`),
      api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100`),
    ]);
    setItems(ai.data);
    setSkills(sk.data);
    setSkillSets(ss.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);
  const portfolioLinks = useMemo(
    () =>
      portfolioRaw
        .split(/\n|,/)
        .map((s) => s.trim())
        .filter((s) => /^https?:\/\//i.test(s)),
    [portfolioRaw],
  );

  const resetEditor = () => {
    setEditingId(null);
    setDraft(null);
    setContent("");
    setEditWordCount(150);
    setSkillIds([]);
  };

  const runWizard = async () => {
    if (accountId == null) return;
    if (!experience.trim()) {
      toaster.create({ title: "Describe your experience", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const { data } = await api<{ content: string; wordCount: number; portfolioLinks: string[] }>(
        `/accounts/${accountId}/ai-templates/wizard`,
        {
          method: "POST",
          json: {
            kind,
            yearsOfExperience: years,
            experience: experience.trim(),
            wordCount,
            portfolioLinks,
            ...(closingName.trim() ? { closingName: closingName.trim() } : {}),
          },
        },
      );
      setDraft(data);
      setContent(data.content);
      setEditWordCount(data.wordCount);
      if (data.portfolioLinks.length) setPortfolioRaw(data.portfolioLinks.join("\n"));
      toaster.create({ title: "Draft ready — review and save below", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Wizard failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (accountId == null) return;
    if (!content.trim() || !skillIds.length) {
      toaster.create({ title: "Content and at least one skill are required", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      const body = {
        wordCount: editWordCount,
        content: content.trim(),
        portfolioLinks,
        skillIds,
      };
      if (editingId != null) {
        await api(`/accounts/${accountId}/ai-templates/${editingId}`, { method: "PUT", json: body });
        toaster.create({ title: "AI template updated", type: "success" });
      } else {
        await api(`/accounts/${accountId}/ai-templates`, { method: "POST", json: body });
        toaster.create({ title: "AI template saved", type: "success" });
      }
      resetEditor();
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (t: AiTemplate) => {
    setEditingId(t.id);
    setDraft(null);
    setContent(t.content);
    setEditWordCount(t.wordCount);
    setSkillIds(t.skillIds);
    setPortfolioRaw((t.portfolioLinks ?? []).join("\n"));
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

  const confirmDelete = async () => {
    if (accountId == null || deleteId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/ai-templates/${deleteId}`, { method: "DELETE" });
      toaster.create({ title: "AI template deleted", type: "success" });
      if (editingId === deleteId) resetEditor();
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
      <PageHeader title="AI Templates" description="Prompt-style templates for AI proposals. Use the wizard, review the draft, then save." />

      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          Wizard
        </Text>
        <Stack gap={3} maxW="lg">
          <Checkbox checked={kind === "company"} onCheckedChange={(d) => setKind(d.checked ? "company" : "individual")}>
            Bidding as a company (unchecked = individual)
          </Checkbox>
          <label className="text-sm font-medium">
            Years of experience
            <Input type="number" mt={1} min={0} max={60} value={years} onChange={(e) => setYears(Number(e.target.value))} />
          </label>
          <label className="text-sm font-medium">
            Experience summary
            <Textarea mt={1} rows={3} value={experience} onChange={(e) => setExperience(e.target.value)} placeholder="Your strengths and domains…" />
          </label>
          <label className="text-sm font-medium">
            Closing name (optional)
            <Input mt={1} value={closingName} onChange={(e) => setClosingName(e.target.value)} placeholder="Khizar" />
          </label>
          <label className="text-sm font-medium">
            Target word count
            <Input type="number" mt={1} min={20} max={1000} value={wordCount} onChange={(e) => setWordCount(Number(e.target.value))} />
          </label>
          <label className="text-sm font-medium">
            Portfolio links (one per line)
            <Textarea mt={1} rows={2} value={portfolioRaw} onChange={(e) => setPortfolioRaw(e.target.value)} placeholder="https://…" />
          </label>
          <Button colorPalette="teal" loading={busy} onClick={() => void runWizard()}>
            Generate draft
          </Button>
        </Stack>
      </Surface>

      {(draft || editingId != null || content) && (
        <Surface mb={4}>
          <Text fontWeight="600" mb={2}>
            {editingId != null ? "Edit AI template" : "Review & save draft"}
          </Text>
          {draft && (
            <Text fontSize="xs" color="fg.muted" mb={2}>
              Wizard draft ready — edit before saving.
            </Text>
          )}
          <label className="text-sm font-medium">
            Word count
            <Input type="number" mt={1} maxW="160px" value={editWordCount} onChange={(e) => setEditWordCount(Number(e.target.value))} />
          </label>
          <WildcardChips variant="ai" onInsert={insertWildcard} />
          <Textarea ref={textareaRef} mt={2} rows={8} value={content} onChange={(e) => setContent(e.target.value)} aria-label="AI template content" />
          <Text fontSize="sm" fontWeight="600" mt={3} mb={1}>
            Skills
          </Text>
          <SkillMultiSelect skills={included} skillSets={skillSets} value={skillIds} onChange={setSkillIds} />
          <HStack mt={3} gap={2}>
            <Button colorPalette="teal" loading={busy} onClick={() => void save()}>
              {editingId != null ? "Update" : "Save AI template"}
            </Button>
            <Button variant="outline" onClick={resetEditor} disabled={busy}>
              Clear
            </Button>
          </HStack>
        </Surface>
      )}

      {items.length === 0 && <Text color="fg.muted">No AI templates yet.</Text>}
      {items.map((t) => (
        <Surface key={t.id} mb={2}>
          <HStack justify="space-between" mb={1}>
            <Text fontSize="xs" color="fg.muted">
              ~{t.wordCount} words · {t.skillIds.length} skills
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
        title="Delete AI template?"
        description="Skills will lose this AI coverage until you add another template."
        confirmLabel="Delete"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
