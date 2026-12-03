import { Alert, Button, CloseButton, Dialog, HStack, Input, Link as ChakraLink, Portal, SimpleGrid, Stack, Text, Textarea } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuExternalLink, LuShuffle } from "react-icons/lu";
import { api, ApiError, newIdempotencyKey } from "@/api/client";
import type { NdaResult, NdaSigner } from "@/api/types";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { UnitNumberInput } from "@/components/ui/number-input";
import { toaster } from "@/components/ui/toaster";

export interface SignNdaTarget {
  projectId: number;
  title: string;
  currency: string;
  type: string;
  link: string | null;
  skillId?: number;
}

const EMPTY: NdaSigner = { fullName: "", address: "", city: "", state: "", phone: "", country: "" };

const FIELDS: { key: keyof NdaSigner; label: string; autoComplete: string }[] = [
  { key: "fullName", label: "Full legal name", autoComplete: "name" },
  { key: "phone", label: "Phone", autoComplete: "tel" },
  { key: "address", label: "Address", autoComplete: "street-address" },
  { key: "city", label: "City", autoComplete: "address-level2" },
  { key: "state", label: "State or province", autoComplete: "address-level1" },
  { key: "country", label: "Country", autoComplete: "country-name" },
];

const OUTCOME: Record<NdaResult, string> = {
  signed: "NDA signed and bid placed",
  already_signed: "NDA was already signed; bid placed",
  simulated: "Simulated: nothing was signed or sent",
};

/** Mounted only while open, so every project starts with a fresh form and an unticked agreement. */
export function SignNdaModal({ accountId, target, onClose, onPlaced }: { accountId: number; target: SignNdaTarget; onClose: () => void; onPlaced: () => void }) {
  const [signer, setSigner] = useState<NdaSigner>(EMPTY);
  const [agreed, setAgreed] = useState(false);
  const [amount, setAmount] = useState(0);
  const [periodDays, setPeriodDays] = useState(7);
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [round, setRound] = useState(0);

  const { projectId, skillId } = target;
  const isHourly = target.type.toLowerCase() === "hourly";

  useEffect(() => {
    let live = true;
    void api<{ signer: NdaSigner | null }>(`/accounts/${accountId}/bids/nda-signer`)
      .then((r) => {
        if (live && r.data.signer) setSigner(r.data.signer);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [accountId]);

  useEffect(() => {
    let live = true;
    void api<{ plan: { ok: true; amount: number; periodDays: number; proposal: { text: string } } | { ok: false; reason: string; detail?: string } }>(`/accounts/${accountId}/projects/${projectId}/preview-bid`, {
      method: "POST",
      json: skillId !== undefined ? { skillId } : {},
    })
      .then(({ data }) => {
        if (!live) return;
        if (!data.plan.ok) {
          setNote(`No proposal could be generated (${data.plan.detail ?? data.plan.reason}). Write your own and set the price.`);
          return;
        }
        setNote(null);
        setAmount(data.plan.amount);
        setPeriodDays(data.plan.periodDays);
        setText(data.plan.proposal.text);
      })
      .catch((e: unknown) => {
        if (live) setNote(e instanceof ApiError ? e.message : "Preview failed");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [accountId, projectId, skillId, round]);

  const complete = agreed && amount > 0 && periodDays >= 1 && text.trim() !== "" && FIELDS.every((f) => signer[f.key].trim() !== "");

  const submit = async () => {
    setPlacing(true);
    try {
      const { data } = await api<{ nda: NdaResult | null; bid: { amount: number } }>(`/accounts/${accountId}/projects/${projectId}/bids`, {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: { text, amount, periodDays, nda: { accept: true, ...signer } },
      });
      toaster.create({ title: data.nda ? OUTCOME[data.nda] : "Bid placed", description: `${data.bid.amount} ${target.currency}`, type: "success" });
      onPlaced();
      onClose();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Sign NDA and bid failed", type: "error" });
    } finally {
      setPlacing(false);
    }
  };

  return (
    <Dialog.Root
      open
      placement="center"
      size="lg"
      scrollBehavior="inside"
      onOpenChange={(d) => {
        if (!d.open && !placing) onClose();
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content aria-label="Sign NDA and bid" maxW="660px" mx={4} overscrollBehavior="contain">
            <Dialog.Header borderBottomWidth="1px" borderColor="border.muted" px={6} py={4}>
              <Dialog.Title fontSize="md" fontWeight="semibold" pr={8}>
                Sign NDA and Bid · {target.title}
              </Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" aria-label="Close NDA modal" disabled={placing} />
              </Dialog.CloseTrigger>
            </Dialog.Header>
            <Dialog.Body px={6} py={5}>
              <Stack gap={4}>
                <Alert.Root status="warning" variant="subtle" rounded="md">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description fontSize="sm">
                      Signing is a legal agreement in the name below and cannot be undone from BidPilot. The NDA is signed first, then the bid is placed.{" "}
                      {target.link ? (
                        <ChakraLink href={target.link} target="_blank" rel="noreferrer" fontWeight="semibold">
                          Read the project on Freelancer
                          <LuExternalLink size={12} aria-hidden="true" />
                        </ChakraLink>
                      ) : null}
                    </Alert.Description>
                  </Alert.Content>
                </Alert.Root>

                <SimpleGrid columns={{ base: 1, sm: 2 }} gap={3}>
                  {FIELDS.map((f) => (
                    <Field key={f.key} label={f.label}>
                      <Input aria-label={f.label} autoComplete={f.autoComplete} value={signer[f.key]} onChange={(e) => setSigner((s) => ({ ...s, [f.key]: e.target.value }))} bg="bg.panel" />
                    </Field>
                  ))}
                </SimpleGrid>

                <SimpleGrid columns={{ base: 1, sm: 2 }} gap={3}>
                  <Field label={`Amount (${target.currency})`}>
                    <UnitNumberInput aria-label="Bid amount" value={amount} min={0} unit={target.currency} onValueChange={(v) => setAmount(v ?? 0)} />
                  </Field>
                  <Field label={`Period (${isHourly ? "hr/week" : "days"})`}>
                    <UnitNumberInput aria-label="Bid period" value={periodDays} min={1} unit={isHourly ? "hr/wk" : "days"} onValueChange={(v) => setPeriodDays(v ?? 1)} />
                  </Field>
                </SimpleGrid>

                {note ? (
                  <Text fontSize="sm" color="fg.muted">
                    {note}
                  </Text>
                ) : null}

                <Field label="Proposal">
                  <Textarea aria-label="Proposal text" value={text} onChange={(e) => setText(e.target.value)} rows={7} bg="bg.panel" />
                </Field>

                <Checkbox size="sm" checked={agreed} onCheckedChange={(d) => setAgreed(d.checked === true)}>
                  <Text fontSize="sm">I have read this project's NDA terms and agree to sign it in this name.</Text>
                </Checkbox>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer borderTopWidth="1px" borderColor="border.muted" px={6} py={4} justifyContent="space-between" flexWrap="wrap" gap={3}>
              <Button variant="outline" size="sm" loading={loading} disabled={placing} onClick={() => {
                setLoading(true);
                setRound((n) => n + 1);
              }}>
                <LuShuffle size={14} />
                Generate Random Bid
              </Button>
              <HStack gap={2}>
                <Button variant="outline" size="sm" onClick={onClose} disabled={placing}>
                  Cancel
                </Button>
                <Button colorPalette="brand" size="sm" loading={placing} disabled={!complete || loading} onClick={() => void submit()}>
                  Sign NDA and bid
                </Button>
              </HStack>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
