import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Input,
  SegmentGroup,
  Link as ChakraLink,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Wrap,
} from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuPencil, LuPlus, LuSparkles, LuTrash2, LuWandSparkles } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, AiTemplate, SkillSet } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { SkillMultiSelect } from "@/components/skills/SkillMultiSelect";
import { insertAtCursor, WildcardChips } from "@/components/templates/WildcardChips";
import { WildcardText } from "@/components/templates/WildcardText";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { UnitNumberInput } from "@/components/ui/number-input";
import { toaster } from "@/components/ui/toaster";

/** Skill names shown in a row before "+N more". */
const SKILL_NAMES_SHOWN = 6;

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
  const [formOpen, setFormOpen] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const [ai, sk, ss] = await Promise.all([
        api<AiTemplate[]>(`/accounts/${accountId}/ai-templates?pageSize=100`),
        api<AccountSkill[]>(`/accounts/${accountId}/skills`),
        api<SkillSet[]>(`/accounts/${accountId}/skill-sets?pageSize=100`),
      ]);
      setItems(ai.data);
      setSkills(sk.data);
      setSkillSets(ss.data);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const included = useMemo(() => skills.filter((s) => s.state === "included"), [skills]);
  const skillName = useMemo(() => new Map(skills.map((s) => [s.skillId, s.name])), [skills]);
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
    setFormOpen(false);
    setManualMode(false);
    setDraft(null);
    setContent("");
    setEditWordCount(150);
    setSkillIds([]);
  };

  const openNew = () => {
    setEditingId(null);
    setManualMode(false);
    setDraft(null);
    setContent("");
    setEditWordCount(150);
    setSkillIds([]);
    setFormOpen(true);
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
    setFormOpen(true);
    setDraft(null);
    setContent(t.content);
    setEditWordCount(t.wordCount);
    setSkillIds(t.skillIds);
    setPortfolioRaw((t.portfolioLinks ?? []).join("\n"));
  };

  /** The "Add all skills" link: gives the template every included skill, keeping the rest of it as it is. */
  const addAllSkills = async (t: AiTemplate) => {
    if (accountId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/ai-templates/${t.id}`, {
        method: "PUT",
        json: { wordCount: t.wordCount, content: t.content, portfolioLinks: t.portfolioLinks, skillIds: included.map((s) => s.skillId) },
      });
      toaster.create({ title: "All included skills added", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not add the skills", type: "error" });
    } finally {
      setBusy(false);
    }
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

  if (accountId == null) return <Text color="fg.muted">Select an account.</Text>;

  return (
    <Stack gap={4}>
      <PageHeader
        title="AI Templates"
        actions={
          !formOpen ? (
            <Button size="sm" colorPalette="brand" onClick={openNew}>
              <LuPlus size={14} />
              Add AI Template
            </Button>
          ) : null
        }
      />

      {formOpen && editingId == null ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              Template Wizard
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4} maxW="640px">
              <Field label="Profile voice">
                <SegmentGroup.Root
                  size="sm"
                  value={kind}
                  onValueChange={(d) => {
                    if (d.value === "individual" || d.value === "company") setKind(d.value);
                  }}
                  w="fit-content"
                >
                  <SegmentGroup.Indicator />
                  <SegmentGroup.Item value="individual" cursor="pointer">
                    <SegmentGroup.ItemText>Individual</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                  <SegmentGroup.Item value="company" cursor="pointer">
                    <SegmentGroup.ItemText>Company</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                </SegmentGroup.Root>
              </Field>

              <SimpleGrid columns={{ base: 1, sm: 3 }} gap={3}>
                <Field label="Years of experience">
                  <UnitNumberInput
                    min={0}
                    max={60}
                    unit="yrs"
                    value={years}
                    onValueChange={(v) => setYears(v ?? 0)}
                  />
                </Field>
                <Field label="Target word count">
                  <UnitNumberInput
                    min={20}
                    max={1000}
                    unit="words"
                    value={wordCount}
                    onValueChange={(v) => setWordCount(v ?? 150)}
                  />
                </Field>
                <Field label="Closing name (optional)">
                  <Input
                    size="sm"
                    value={closingName}
                    onChange={(e) => setClosingName(e.target.value)}
                    placeholder="Khizar"
                    bg="bg.panel"
                  />
                </Field>
              </SimpleGrid>

              <Field label="Experience summary">
                <Textarea
                  rows={3}
                  value={experience}
                  onChange={(e) => setExperience(e.target.value)}
                  placeholder="Your strengths and domains…"
                  bg="bg.panel"
                />
              </Field>

              <Field label="Portfolio links (one per line)">
                <Textarea
                  rows={2}
                  value={portfolioRaw}
                  onChange={(e) => setPortfolioRaw(e.target.value)}
                  placeholder="https://…"
                  bg="bg.panel"
                />
              </Field>
            </Stack>
          </Card.Body>
          <Card.Footer px={5} py={3} borderTopWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <HStack gap={2} flexWrap="wrap">
              <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void runWizard()}>
                <LuWandSparkles size={14} />
                Generate draft
              </Button>
              <Button size="sm" variant="outline" onClick={() => setManualMode(true)} disabled={busy}>
                Write manually
              </Button>
              <Button size="sm" variant="ghost" onClick={resetEditor} disabled={busy}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      {draft || manualMode || editingId != null || content ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              {editingId != null ? "Edit AI template" : "Review & save draft"}
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <Stack gap={4}>
              {draft ? (
                <Alert.Root status="info" variant="subtle" rounded="md">
                  <Alert.Indicator />
                  <Alert.Description fontSize="xs">
                    Wizard draft ready — edit and assign skills before saving.
                  </Alert.Description>
                </Alert.Root>
              ) : null}

              <Field label="Word count" maxW="190px">
                <UnitNumberInput
                  min={20}
                  max={1000}
                  unit="words"
                  value={editWordCount}
                  onValueChange={(v) => setEditWordCount(v ?? 150)}
                />
              </Field>

              <WildcardChips variant="ai" onInsert={insertWildcard} />

              <Field label="AI template content">
                <Textarea
                  ref={textareaRef}
                  rows={8}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  aria-label="AI template content"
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
                {editingId != null ? "Update" : "Save AI template"}
              </Button>
              <Button size="sm" variant="outline" onClick={resetEditor} disabled={busy}>
                Cancel
              </Button>
            </HStack>
          </Card.Footer>
        </Card.Root>
      ) : null}

      {loading && items.length === 0 ? (
        <CardSkeleton count={2} />
      ) : items.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuSparkles />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No AI templates yet</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Use the Template Wizard above to generate your first AI proposal prompt.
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
                <Table.ColumnHeader minW="320px" fontSize="sm" fontWeight="semibold">
                  Content
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="200px" fontSize="sm" fontWeight="semibold">
                  Portfolio
                </Table.ColumnHeader>
                <Table.ColumnHeader minW="190px" fontSize="sm" fontWeight="semibold">
                  Skills
                </Table.ColumnHeader>
                <Table.ColumnHeader w="130px" fontSize="sm" fontWeight="semibold">
                  Actions
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {items.map((t) => {
                const names = t.skillIds.map((id) => skillName.get(id)).filter((n): n is string => Boolean(n));
                const missing = included.filter((s) => !t.skillIds.includes(s.skillId)).length;
                return (
                  <Table.Row key={t.id} data-testid="ai-template-row">
                    <Table.Cell verticalAlign="top">
                      <Stack gap={2}>
                        <Badge size="sm" variant="solid" colorPalette="gray" w="fit-content" className="tabular-nums">
                          {t.wordCount} words
                        </Badge>
                        <WildcardText text={t.content} fontSize="sm" color="fg" />
                      </Stack>
                    </Table.Cell>
                    <Table.Cell verticalAlign="top">
                      {t.portfolioLinks.length === 0 ? (
                        <Text fontSize="sm" color="fg.muted">
                          No portfolio links
                        </Text>
                      ) : (
                        <Stack gap={1}>
                          {t.portfolioLinks.map((link) =>
                            /^https?:\/\//i.test(link) ? (
                              <ChakraLink
                                key={link}
                                href={link}
                                target="_blank"
                                rel="noreferrer noopener"
                                fontSize="sm"
                                color="brand.fg"
                                wordBreak="break-all"
                                _hover={{ textDecoration: "underline" }}
                              >
                                {link}
                              </ChakraLink>
                            ) : (
                              <Text key={link} fontSize="sm" color="fg.muted" wordBreak="break-all">
                                {link}
                              </Text>
                            ),
                          )}
                        </Stack>
                      )}
                    </Table.Cell>
                    <Table.Cell verticalAlign="top">
                      <Stack gap={1.5} align="flex-start">
                        <Badge size="sm" variant="subtle" colorPalette="brand" className="tabular-nums">
                          {t.skillIds.length} of {included.length} skills
                        </Badge>
                        {names.length ? (
                          <Wrap gap={1}>
                            {names.slice(0, SKILL_NAMES_SHOWN).map((n) => (
                              <Badge key={n} size="xs" variant="outline">
                                {n}
                              </Badge>
                            ))}
                            {names.length > SKILL_NAMES_SHOWN ? (
                              <Badge size="xs" variant="outline" title={names.slice(SKILL_NAMES_SHOWN).join(", ")}>
                                +{names.length - SKILL_NAMES_SHOWN} more
                              </Badge>
                            ) : null}
                          </Wrap>
                        ) : null}
                        {missing > 0 ? (
                          <Button type="button" size="xs" variant="plain" colorPalette="green" px={0} disabled={busy} onClick={() => void addAllSkills(t)}>
                            Add all skills
                          </Button>
                        ) : null}
                      </Stack>
                    </Table.Cell>
                    <Table.Cell verticalAlign="top">
                      <Stack gap={1.5} align="flex-start">
                        <Button size="xs" variant="outline" onClick={() => startEdit(t)}>
                          <LuPencil size={12} />
                          Edit
                        </Button>
                        <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(t.id)}>
                          <LuTrash2 size={12} />
                          Delete
                        </Button>
                      </Stack>
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      )}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete AI template?"
        description="Skills will lose this AI coverage until you add another template."
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Stack>
  );
}
