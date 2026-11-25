import {
  Button,
  CloseButton,
  Dialog,
  HStack,
  Portal,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuShuffle } from "react-icons/lu";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { UnitNumberInput } from "@/components/ui/number-input";
import { toaster } from "@/components/ui/toaster";

export interface CustomizeTarget {
  projectId: number;
  title: string;
  currency: string;
  type: string;
  skills: { id: number; name: string }[];
}

export function CustomizeBidModal({
  accountId,
  target,
  onClose,
  onPlaced,
}: {
  accountId: number;
  target: CustomizeTarget | null;
  onClose: () => void;
  onPlaced?: () => void;
}) {
  const [skillId, setSkillId] = useState<number | "">("");
  const [amount, setAmount] = useState<number>(0);
  const [periodDays, setPeriodDays] = useState<number>(7);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [placing, setPlacing] = useState(false);

  const generate = useCallback(
    async (chosenSkill?: number | "") => {
      if (!target) return;
      setLoading(true);
      try {
        const sid = chosenSkill !== undefined ? chosenSkill : skillId;
        const { data } = await api<{
          plan: { ok: true; amount: number; periodDays: number; proposal: { text: string }; skill?: { id: number } } | { ok: false; reason: string; detail?: string };
        }>(`/accounts/${accountId}/projects/${target.projectId}/preview-bid`, {
          method: "POST",
          json: sid !== "" ? { skillId: Number(sid) } : {},
        });
        if (!data.plan.ok) {
          toaster.create({ title: `Preview: ${data.plan.detail ?? data.plan.reason}`, type: "warning" });
          return;
        }
        setAmount(data.plan.amount);
        setPeriodDays(data.plan.periodDays);
        setText(data.plan.proposal.text);
        if (chosenSkill === undefined && data.plan.skill?.id) {
          setSkillId(data.plan.skill.id);
        }
      } catch (e) {
        toaster.create({ title: e instanceof ApiError ? e.message : "Preview failed", type: "error" });
      } finally {
        setLoading(false);
      }
    },
    [accountId, target, skillId],
  );

  useEffect(() => {
    if (!target) return;
    setSkillId("");
    setText("");
    void generate("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- generate once when modal opens for a project
  }, [target?.projectId]);

  if (!target) return null;

  const isHourly = target.type.toLowerCase() === "hourly";

  const place = async () => {
    setPlacing(true);
    try {
      const { data } = await api<{ bid: { status: string; amount: number }; simulated: boolean }>(
        `/accounts/${accountId}/projects/${target.projectId}/bids`,
        {
          method: "POST",
          headers: { "Idempotency-Key": newIdempotencyKey() },
          json: { text, amount, periodDays },
        },
      );
      toaster.create({
        title: `Bid ${data.bid.status}`,
        description: data.simulated ? `Simulated · ${data.bid.amount} ${target.currency}` : `${data.bid.amount} ${target.currency}`,
        type: "success",
      });
      onPlaced?.();
      onClose();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Place bid failed", type: "error" });
    } finally {
      setPlacing(false);
    }
  };

  return (
    <Dialog.Root
      open={Boolean(target)}
      placement="center"
      size="lg"
      onOpenChange={(d) => {
        if (!d.open && !placing) onClose();
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content aria-label="Customize bid" maxW="660px" mx={4} overscrollBehavior="contain">
            <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={6} py={4}>
              <Dialog.Title fontSize="md" fontWeight="semibold" pr={8}>
                Customize Bid · {target.title}
              </Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" aria-label="Close customize modal" disabled={placing} />
              </Dialog.CloseTrigger>
            </Dialog.Header>
            <Dialog.Body px={6} py={5}>
              <Stack gap={4}>
                <HStack gap={2.5} flexWrap="wrap" align="flex-end">
                  <Field label="Skill" flex="1" minW="220px">
                    <AppNativeSelect
                      aria-label="Generate for skill"
                      value={skillId}
                      onChange={(e) => {
                        const val = e.target.value ? Number(e.target.value) : "";
                        setSkillId(val);
                        void generate(val);
                      }}
                    >
                      <option value="">Auto / Random matching skill</option>
                      {target.skills.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </AppNativeSelect>
                  </Field>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={loading}
                    onClick={() => void generate()}
                  >
                    <LuShuffle size={14} />
                    Generate Random Bid
                  </Button>
                </HStack>

                <SimpleGrid columns={{ base: 1, sm: 2 }} gap={3}>
                  <Field label={`Amount (${target.currency})`}>
                    <UnitNumberInput
                      aria-label="Bid amount"
                      value={amount}
                      min={0}
                      unit={target.currency}
                      onValueChange={(v) => setAmount(v ?? 0)}
                    />
                  </Field>
                  <Field label={`Period (${isHourly ? "hr/week" : "days"})`}>
                    <UnitNumberInput
                      aria-label="Bid period"
                      value={periodDays}
                      min={1}
                      unit={isHourly ? "hr/wk" : "days"}
                      onValueChange={(v) => setPeriodDays(v ?? 1)}
                    />
                  </Field>
                </SimpleGrid>

                <Field label="Proposal">
                  <Textarea
                    aria-label="Proposal text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={8}
                    bg="bg.panel"
                  />
                </Field>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer
              borderTopWidth="1px"
              borderColor="border.muted"
              px={6}
              py={4}
              justifyContent="space-between"
              flexWrap="wrap"
              gap={3}
            >
              <Text fontSize="xs" color="fg.muted">
                Edit proposal or click Generate Random Bid to remix.
              </Text>
              <HStack gap={2}>
                <Button variant="outline" size="sm" onClick={onClose} disabled={placing}>
                  Cancel
                </Button>
                <Button
                  colorPalette="brand"
                  size="sm"
                  loading={placing}
                  disabled={!text.trim()}
                  onClick={() => void place()}
                >
                  Place customized bid
                </Button>
              </HStack>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
