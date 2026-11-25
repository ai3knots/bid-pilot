import {
  Alert,
  Badge,
  Box,
  Button,
  CloseButton,
  Dialog,
  HStack,
  Input,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useEffect, useState, type FormEvent } from "react";
import { LuCheck, LuInfo, LuX } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { FeedProject } from "@/api/types";
import { Field } from "@/components/ui/field";

interface ReportCheck {
  ok: boolean;
  text: string;
}

interface ProjectReport {
  sections: {
    project: ReportCheck[];
    client: ReportCheck[];
    templates: ReportCheck[];
  };
  footer: string;
}

interface LookupResponse {
  found: boolean;
  hint: string | null;
  project: FeedProject | null;
  report: ProjectReport | null;
}

function formatPostedAt(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
}

function CheckList({ title, items }: { title?: string; items: ReportCheck[] }) {
  if (!items.length) return null;
  return (
    <Stack gap={2}>
      {title ? (
        <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" letterSpacing="0.05em" color="fg.muted">
          {title}
        </Text>
      ) : null}
      <Stack gap={1.5}>
        {items.map((c, i) => (
          <HStack
            key={i}
            align="start"
            gap={2}
            px={2.5}
            py={1.5}
            rounded="sm"
            bg={c.ok ? "green.50" : "red.50"}
            color={c.ok ? "green.800" : "red.800"}
            borderWidth="1px"
            borderColor={c.ok ? "green.200" : "red.200"}
            fontSize="sm"
          >
            <Box mt="2px" flexShrink={0} aria-hidden>
              {c.ok ? <LuCheck size={14} /> : <LuX size={14} />}
            </Box>
            <Text>{c.text}</Text>
          </HStack>
        ))}
      </Stack>
    </Stack>
  );
}

export function ProjectReportModal({
  open,
  initialLink = "",
  onClose,
}: {
  open: boolean;
  initialLink?: string;
  onClose: () => void;
}) {
  const { accountId } = useAccount();
  const [link, setLink] = useState(initialLink);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResponse | null>(null);

  const runCheck = async (rawLink: string) => {
    if (accountId == null) return;
    const trimmed = rawLink.trim();
    if (trimmed.length < 10) {
      setError("Paste a Freelancer project link.");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const { data } = await api<LookupResponse>(`/accounts/${accountId}/projects/lookup?link=${encodeURIComponent(trimmed)}`);
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lookup failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setLink(initialLink);
    setError(null);
    setResult(null);
    if (initialLink.trim().length >= 10 && accountId != null) {
      void runCheck(initialLink);
    }
    // Only re-run when the modal opens with a new link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialLink, accountId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    await runCheck(link);
  };

  const p = result?.project;
  const report = result?.report;

  return (
    <Dialog.Root
      open={open}
      placement="center"
      size="lg"
      onOpenChange={(d) => {
        if (!d.open) onClose();
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content aria-label="Project Report" maxW="680px" mx={4} overscrollBehavior="contain">
            <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={6} py={4}>
              <Dialog.Title fontSize="md" fontWeight="semibold">
                Project Report
              </Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" aria-label="Close" />
              </Dialog.CloseTrigger>
            </Dialog.Header>
            <Dialog.Body px={6} py={5}>
              <Stack gap={4}>
                <Box as="form" onSubmit={(e) => void check(e)}>
                  <HStack align="flex-end" gap={2.5} flexWrap="wrap">
                    <Field label="Freelancer project link" flex="1" minW="240px">
                      <Input
                        id="project-report-link"
                        type="url"
                        size="sm"
                        required
                        placeholder="https://www.freelancer.com/projects/…"
                        value={link}
                        onChange={(e) => setLink(e.target.value)}
                        bg="bg.panel"
                      />
                    </Field>
                    <Button type="submit" size="sm" colorPalette="brand" loading={loading}>
                      Check Project
                    </Button>
                  </HStack>
                </Box>

                {error ? (
                  <Alert.Root status="error" variant="subtle" rounded="md">
                    <Alert.Indicator />
                    <Alert.Description fontSize="sm">{error}</Alert.Description>
                  </Alert.Root>
                ) : null}

                {result && !result.found ? (
                  <Alert.Root status="info" variant="subtle" rounded="md">
                    <Alert.Indicator />
                    <Alert.Description fontSize="sm">
                      {result.hint ?? "BidPilot has not seen this project."}
                    </Alert.Description>
                  </Alert.Root>
                ) : null}

                {result?.found && p ? (
                  <Stack gap={3.5}>
                    <Stack gap={1}>
                      <HStack justify="space-between" align="start" flexWrap="wrap" gap={2}>
                        <Text fontSize="md" fontWeight="semibold" color="fg">
                          {p.title}
                        </Text>
                        <HStack gap={2} flexShrink={0}>
                          <Badge variant="subtle" size="sm">
                            {formatPostedAt(p.postedAt)}
                          </Badge>
                          <Badge variant="outline" size="sm" className="tabular-nums">
                            ID: {p.freelancerProjectId}
                          </Badge>
                        </HStack>
                      </HStack>
                      {p.skills?.length > 0 ? (
                        <Text fontSize="xs" color="fg.muted">
                          {p.skills.map((s) => s.name).join(", ")}
                        </Text>
                      ) : null}
                    </Stack>

                    {result.hint ? (
                      <Alert.Root status="info" variant="subtle" rounded="md">
                        <Alert.Indicator />
                        <Alert.Description fontSize="sm">{result.hint}</Alert.Description>
                      </Alert.Root>
                    ) : null}

                    {report ? (
                      <Stack gap={3}>
                        <CheckList items={report.sections.project} />
                        <CheckList title="Client details" items={report.sections.client} />
                        <CheckList title="Template settings" items={report.sections.templates} />
                        <HStack gap={2} fontSize="xs" color="fg.muted" pt={1}>
                          <LuInfo size={14} />
                          <Text>{report.footer}</Text>
                        </HStack>
                      </Stack>
                    ) : null}
                  </Stack>
                ) : null}
              </Stack>
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
