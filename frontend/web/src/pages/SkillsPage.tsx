import { Box, Button, Heading, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import { Checkbox } from "@/components/ui/checkbox";
import { toaster } from "@/components/ui/toaster";

interface Skill {
  skillId: number;
  name: string;
  state: "included" | "excluded";
  enabled: boolean;
  priority: number | null;
}

interface CatalogSkill {
  skillId: number;
  name: string;
  inAccount: "included" | "excluded" | null;
}

export function SkillsPage() {
  const { accountId } = useAccount();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [q, setQ] = useState("");
  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<Skill[]>(`/accounts/${accountId}/skills`);
    setSkills(data);
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const sync = async () => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/skills/sync`, { method: "POST", json: {} });
      await load();
      toaster.create({ title: "Skills synced", type: "success" });
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Sync failed", type: "error" });
    }
  };

  const setState = async (skillId: number, state: "included" | "excluded") => {
    if (accountId == null) return;
    await api(`/accounts/${accountId}/skills/${skillId}`, { method: "PATCH", json: { state } });
    await load();
  };

  const setEnabled = async (skillId: number, enabled: boolean) => {
    if (accountId == null) return;
    await api(`/accounts/${accountId}/skills/${skillId}`, { method: "PATCH", json: { enabled } });
    await load();
  };

  const searchCatalog = async () => {
    if (accountId == null || q.trim().length < 2) return;
    const { data } = await api<CatalogSkill[]>(`/accounts/${accountId}/skills/catalog?q=${encodeURIComponent(q)}`);
    setCatalog(data);
  };

  const addExcluded = async (skill: CatalogSkill) => {
    if (accountId == null) return;
    await api(`/accounts/${accountId}/skills`, { method: "POST", json: { skillId: skill.skillId, name: skill.name, state: "excluded" } });
    await load();
  };

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <Stack gap={4}>
      <HStack justify="space-between">
        <Heading size="md">Skills</Heading>
        <Button size="sm" colorPalette="teal" onClick={() => void sync()}>
          Sync from Freelancer
        </Button>
      </HStack>
      <HStack>
        <Input placeholder="Search catalog to exclude…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size="sm" variant="outline" onClick={() => void searchCatalog()}>
          Search
        </Button>
      </HStack>
      {catalog.length > 0 && (
        <Box bg="white" borderWidth="1px" rounded="md" p={3}>
          {catalog.map((c) => (
            <HStack key={c.skillId} justify="space-between" py={1}>
              <Text fontSize="sm">{c.name}</Text>
              <Button size="xs" onClick={() => void addExcluded(c)}>
                Exclude
              </Button>
            </HStack>
          ))}
        </Box>
      )}
      {skills.map((s) => (
        <Box key={s.skillId} bg="white" borderWidth="1px" rounded="md" p={3}>
          <HStack justify="space-between">
            <Text fontWeight="medium">
              {s.name}{" "}
              <Text as="span" fontSize="xs" color="fg.muted">
                ({s.state})
              </Text>
            </Text>
            <HStack gap={4}>
              <Checkbox checked={s.enabled} onCheckedChange={(d) => void setEnabled(s.skillId, !!d.checked)}>
                On
              </Checkbox>
              <Button size="xs" variant="outline" onClick={() => void setState(s.skillId, s.state === "included" ? "excluded" : "included")}>
                Make {s.state === "included" ? "excluded" : "included"}
              </Button>
            </HStack>
          </HStack>
        </Box>
      ))}
    </Stack>
  );
}
