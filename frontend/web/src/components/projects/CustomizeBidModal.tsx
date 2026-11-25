import { Button, HStack, Input, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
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
    <div className="bp-modal-backdrop" role="presentation" onClick={() => !placing && onClose()}>
      <div className="bp-modal" role="dialog" aria-modal="true" aria-label="Customize bid" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="bp-modal-close" aria-label="Close customize modal" onClick={onClose}>
          ×
        </button>
        <div className="bp-modal-head">
          <h2>Customize Bid · {target.title}</h2>
        </div>
        <div className="bp-modal-body">
          <HStack gap={2} mb={3} flexWrap="wrap" align="flex-end">
            <label className="text-sm font-medium">
              Skill
              <select
                aria-label="Generate for skill"
                style={{ display: "block", marginTop: 4 }}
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
              </select>
            </label>
            <Button size="sm" variant="outline" loading={loading} onClick={() => void generate()}>
              Generate Random Bid
            </Button>
          </HStack>

          <HStack gap={3} mb={3} flexWrap="wrap">
            <label className="text-sm font-medium">
              Amount ({target.currency})
              <Input type="number" mt={1} w="140px" aria-label="Bid amount" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
            </label>
            <label className="text-sm font-medium">
              Period ({isHourly ? "hr/week" : "days"})
              <Input type="number" mt={1} w="120px" aria-label="Bid period" value={periodDays} onChange={(e) => setPeriodDays(Number(e.target.value))} />
            </label>
          </HStack>

          <Textarea aria-label="Proposal text" value={text} onChange={(e) => setText(e.target.value)} rows={8} mb={3} />
          <HStack justify="space-between" flexWrap="wrap" gap={2}>
            <Text fontSize="xs" color="fg.muted">
              Edit proposal or click Generate Random Bid to remix.
            </Text>
            <HStack gap={2}>
              <Button variant="outline" onClick={onClose} disabled={placing}>
                Cancel
              </Button>
              <Button colorPalette="teal" loading={placing} disabled={!text.trim()} onClick={() => void place()}>
                Place customized bid
              </Button>
            </HStack>
          </HStack>
        </div>
      </div>
    </div>
  );
}
