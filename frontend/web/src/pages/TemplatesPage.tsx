import { Box, Button, Heading, HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

interface Category {
  id: number;
  name: string;
  priority: number;
}
interface Template {
  id: number;
  categoryId: number;
  content: string;
  skillIds: number[];
}
interface AiTemplate {
  id: number;
  wordCount: number;
  content: string;
  portfolioLinks: string[];
  skillIds: number[];
}

export function TemplatesPage() {
  const { accountId } = useAccount();
  const [categories, setCategories] = useState<Category[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [aiTemplates, setAiTemplates] = useState<AiTemplate[]>([]);
  const [draft, setDraft] = useState("");
  const [preview, setPreview] = useState("");

  const load = useCallback(async () => {
    if (accountId == null) return;
    const [c, t, a] = await Promise.all([
      api<Category[]>(`/accounts/${accountId}/template-categories`),
      api<Template[]>(`/accounts/${accountId}/templates`),
      api<AiTemplate[]>(`/accounts/${accountId}/ai-templates`),
    ]);
    setCategories(c.data);
    setTemplates(t.data);
    setAiTemplates(a.data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const ensureDefaults = async () => {
    if (accountId == null) return;
    await api(`/accounts/${accountId}/template-categories/defaults`, { method: "POST", json: {} });
    await load();
  };

  const createTemplate = async () => {
    if (accountId == null || !categories[0] || !draft.trim()) return;
    const skills = await api<{ skillId: number }[]>(`/accounts/${accountId}/skills`);
    const skillIds = skills.data.slice(0, 5).map((s) => s.skillId);
    if (!skillIds.length) {
      toaster.create({ title: "Sync skills first so the template can attach to them", type: "warning" });
      return;
    }
    await api(`/accounts/${accountId}/templates`, {
      method: "POST",
      json: { categoryId: categories[0].id, content: draft, skillIds },
    });
    setDraft("");
    await load();
  };

  const runPreview = async () => {
    if (accountId == null) return;
    const skills = await api<{ skillId: number }[]>(`/accounts/${accountId}/skills`);
    const skillId = skills.data[0]?.skillId;
    if (!skillId) {
      toaster.create({ title: "No skills to preview with", type: "warning" });
      return;
    }
    const { data } = await api<{ text: string }>(`/accounts/${accountId}/templates/preview`, {
      method: "POST",
      json: { skillId },
    });
    setPreview(data.text);
  };

  const wizard = async () => {
    if (accountId == null) return;
    const { data } = await api<{ content: string; wordCount: number; portfolioLinks: string[] }>(`/accounts/${accountId}/ai-templates/wizard`, {
      method: "POST",
      json: {
        kind: "individual",
        yearsOfExperience: 5,
        experience: "Full-stack delivery on Freelancer projects",
        wordCount: 150,
        portfolioLinks: [],
      },
    });
    toaster.create({ title: "Wizard draft ready", description: `${data.wordCount} words`, type: "success" });
    const skills = await api<{ skillId: number }[]>(`/accounts/${accountId}/skills`);
    const skillIds = skills.data.slice(0, 5).map((s) => s.skillId);
    if (!skillIds.length) {
      toaster.create({ title: "Wizard draft created; add skills before saving an AI template", type: "warning" });
      return;
    }
    await api(`/accounts/${accountId}/ai-templates`, {
      method: "POST",
      json: { wordCount: data.wordCount, content: data.content, portfolioLinks: data.portfolioLinks, skillIds },
    });
    await load();
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={6}>
      <HStack justify="space-between">
        <Heading size="md">Templates</Heading>
        <HStack>
          <Button size="sm" variant="outline" onClick={() => void ensureDefaults()}>
            Ensure default categories
          </Button>
          <Button size="sm" variant="outline" onClick={() => void runPreview()}>
            Preview assembly
          </Button>
          <Button size="sm" colorPalette="purple" onClick={() => void wizard()}>
            AI wizard draft
          </Button>
        </HStack>
      </HStack>

      <Box>
        <Text fontWeight="semibold" mb={2}>
          Categories ({categories.length})
        </Text>
        {categories.map((c) => (
          <Text key={c.id} fontSize="sm">
            {c.priority}. {c.name}
          </Text>
        ))}
      </Box>

      <Box bg="white" borderWidth="1px" rounded="md" p={4}>
        <Text fontWeight="semibold" mb={2}>
          Add template
        </Text>
        <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} mb={2} placeholder="Hi {{owner_first_name}}, …" />
        <Button size="sm" colorPalette="teal" onClick={() => void createTemplate()}>
          Save template
        </Button>
      </Box>

      {preview && (
        <Box bg="gray.50" p={3} rounded="md">
          <Text fontSize="sm" whiteSpace="pre-wrap">
            {preview}
          </Text>
        </Box>
      )}

      <Box>
        <Heading size="sm" mb={2}>
          Basic templates ({templates.length})
        </Heading>
        {templates.map((t) => (
          <Box key={t.id} borderWidth="1px" rounded="md" p={3} mb={2} bg="white">
            <Text fontSize="sm" whiteSpace="pre-wrap">
              {t.content}
            </Text>
          </Box>
        ))}
      </Box>

      <Box>
        <Heading size="sm" mb={2}>
          AI templates ({aiTemplates.length})
        </Heading>
        {aiTemplates.map((t) => (
          <Box key={t.id} borderWidth="1px" rounded="md" p={3} mb={2} bg="white">
            <Text fontSize="xs" color="fg.muted" mb={1}>
              ~{t.wordCount} words
            </Text>
            <Text fontSize="sm" whiteSpace="pre-wrap">
              {t.content}
            </Text>
          </Box>
        ))}
      </Box>

      <Input display="none" />
    </Stack>
  );
}
