import { Badge, Box, Button, ButtonGroup, EmptyState, Flex, HStack, IconButton, SegmentGroup, SimpleGrid, Stack, Table, Text } from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuCheck, LuDollarSign, LuPencil, LuPlus, LuTrash2, LuX } from "react-icons/lu";
import type { BudgetTier } from "@/api/types";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { UnitNumberInput } from "@/components/ui/number-input";
import { type Cell, type Commit, CURRENCIES, type FixedRule, PRESETS, type Preset, type ProjectType, cellsOf, plain, presetPrice, priceIn, rangeKey, withCell } from "./fixedPrices";
import { money, moneyRange } from "./format";

/** One price input. It keeps what is typed until the field is left, then saves it (an empty field removes the price). */
function PriceCell({ cell, label, value, onCommit }: { cell: Cell; label: string; value: number | null; onCommit: (price: number | null) => void }) {
  const [draft, setDraft] = useState<number | null>(value);
  const shared = cell.codes.length > 1;
  return (
    <Box borderWidth="1px" borderColor={value !== null ? "brand.300" : "border.muted"} bg={value !== null ? "brand.subtle" : "bg.subtle"} rounded="md" px={3} py={2.5}>
      <Flex justify="space-between" align="baseline" gap={2} mb={1.5} wrap="wrap">
        <Text fontSize="xs" fontWeight="medium" color="fg" className="tabular-nums">
          {plain(cell.min)} – {plain(cell.max)}
        </Text>
        <Text fontSize="2xs" color="fg.muted">
          {cell.codes.join(" · ")}
        </Text>
      </Flex>
      <UnitNumberInput
        unit={shared ? "each" : cell.codes[0]}
        placeholder="No fixed price"
        aria-label={`${label}, ${cell.codes.join(" ")} bid price`}
        value={draft}
        onValueChange={setDraft}
        onCommit={(v) => {
          if (v !== null && v <= 0) {
            setDraft(value); // not a price: put back what is saved
            return;
          }
          if (v !== value) onCommit(v);
        }}
      />
    </Box>
  );
}

/**
 * The fixed-price setup: Freelancer's own budget tiers as a grid (a card per tier, an input per currency), and a table for ranges
 * of your own. The same editor serves the account-wide prices and the prices of one skill or category; it only edits the list it is
 * given and hands every change to `commit`, which saves it. Every change is saved as soon as a field is left.
 */
export function FixedPriceEditor({ rules, tiers, loaded, commit, epoch, ownRangesHint }: { rules: FixedRule[]; tiers: BudgetTier[]; loaded: boolean; commit: Commit; epoch: number; ownRangesHint?: string }) {
  const [type, setType] = useState<ProjectType>("fixed");
  const [currency, setCurrency] = useState<string>("all");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<FixedRule>({ projectType: "fixed", currencyCode: "USD", min: 250, max: 750, price: 450 });
  const [editing, setEditing] = useState<{ key: string; min: number; max: number; price: number } | null>(null);
  const [removing, setRemoving] = useState<FixedRule | null>(null);

  const visibleTiers = useMemo(() => tiers.filter((t) => t.projectType === type).map((t) => ({ tier: t, cells: cellsOf(t, currency) })).filter((t) => t.cells.length > 0), [tiers, type, currency]);

  /** Ranges that are not one of Freelancer's tiers, for the type and currency shown. */
  const tierKeys = useMemo(() => new Set(tiers.flatMap((t) => Object.entries(t.ranges).map(([code, r]) => rangeKey({ projectType: t.projectType, currencyCode: code, min: r.min, max: r.max })))), [tiers]);
  const custom = useMemo(() => rules.filter((r) => r.projectType === type && !tierKeys.has(rangeKey(r)) && (currency === "all" || r.currencyCode === currency)), [rules, type, currency, tierKeys]);

  const applyPreset = (cells: Cell[], preset: Preset, onlyEmpty: boolean) => {
    const label = PRESETS.find((p) => p.value === preset)?.label.toLowerCase() ?? preset;
    void commit((cur) => cells.reduce((acc, c) => (onlyEmpty && priceIn(acc, type, c) !== null ? acc : withCell(acc, type, c, presetPrice(c, preset))), cur), `Set the ${label} price`);
  };

  const filledIn = (cells: Cell[]) => cells.filter((c) => priceIn(rules, type, c) !== null).length;
  const allCells = visibleTiers.flatMap((t) => t.cells);
  const emptyCount = allCells.length - filledIn(allCells);

  const draftProblem = draft.min > draft.max ? "The maximum budget must be at least the minimum" : draft.price <= 0 ? "The bid price must be above 0" : rules.some((r) => rangeKey(r) === rangeKey({ ...draft, projectType: type })) ? "There is already a price for this range" : null;

  const openAdd = () => {
    setDraft({ projectType: type, currencyCode: currency === "all" ? "USD" : currency, min: 250, max: 750, price: 450 });
    setAdding(true);
  };
  const addRange = async () => {
    if (draftProblem) return;
    const rule = { ...draft, projectType: type };
    setAdding(false);
    await commit((cur) => [...cur, rule], `Price added for ${moneyRange(rule.min, rule.max, rule.currencyCode)}`);
  };
  const saveRow = async () => {
    if (!editing) return;
    const e = editing;
    setEditing(null);
    await commit((cur) => cur.map((r) => (rangeKey(r) === e.key ? { ...r, min: e.min, max: e.max, price: e.price } : r)));
  };
  const confirmRemove = async () => {
    if (!removing) return;
    const gone = removing;
    setRemoving(null);
    await commit((cur) => cur.filter((r) => rangeKey(r) !== rangeKey(gone)), `Price removed for ${moneyRange(gone.min, gone.max, gone.currencyCode)}`);
  };

  const rowProblem = editing !== null && (editing.min > editing.max || editing.price <= 0);

  return (
    <Stack gap={5}>
      <Stack gap={3}>
        <HStack gap={3} flexWrap="wrap" align="center" justify="space-between">
          <SegmentGroup.Root size="sm" value={type} onValueChange={(d) => (d.value === "fixed" || d.value === "hourly") && setType(d.value)}>
            <SegmentGroup.Indicator />
            <SegmentGroup.Item value="fixed">
              <SegmentGroup.ItemText>Fixed price projects</SegmentGroup.ItemText>
              <SegmentGroup.ItemHiddenInput />
            </SegmentGroup.Item>
            <SegmentGroup.Item value="hourly">
              <SegmentGroup.ItemText>Hourly projects</SegmentGroup.ItemText>
              <SegmentGroup.ItemHiddenInput />
            </SegmentGroup.Item>
          </SegmentGroup.Root>
          <HStack gap={2} flexWrap="wrap">
            <Text fontSize="xs" color="fg.muted">
              Fill {emptyCount === 1 ? "the empty price" : `${emptyCount} empty prices`} with
            </Text>
            <ButtonGroup size="xs" variant="outline" attached>
              {PRESETS.map((p) => (
                <Button key={p.value} disabled={emptyCount === 0} aria-label={`Fill every empty ${type} price with the ${p.label.toLowerCase()} of its range`} onClick={() => applyPreset(allCells, p.value, true)}>
                  {p.label}
                </Button>
              ))}
            </ButtonGroup>
          </HStack>
        </HStack>
        <Box overflowX="auto" pb={1}>
          <SegmentGroup.Root size="sm" value={currency} onValueChange={(d) => d.value && setCurrency(d.value)}>
            <SegmentGroup.Indicator />
            {["all", ...CURRENCIES].map((c) => (
              <SegmentGroup.Item key={c} value={c}>
                <SegmentGroup.ItemText>{c === "all" ? "All currencies" : c}</SegmentGroup.ItemText>
                <SegmentGroup.ItemHiddenInput />
              </SegmentGroup.Item>
            ))}
          </SegmentGroup.Root>
        </Box>
      </Stack>

      {!loaded ? null : visibleTiers.length === 0 ? (
        <EmptyState.Root py={3}>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <LuDollarSign />
            </EmptyState.Indicator>
            <EmptyState.Title fontSize="sm">No Freelancer budget ranges for this choice</EmptyState.Title>
            <EmptyState.Description fontSize="xs">Choose another currency, or add a range of your own below.</EmptyState.Description>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : (
        <Stack gap={3} data-testid="tier-grid">
          {visibleTiers.map(({ tier, cells }) => {
            const filled = filledIn(cells);
            return (
              <Box key={tier.key} borderWidth="1px" borderColor="border" rounded="lg" bg="bg.panel" data-testid="tier-card">
                <Flex justify="space-between" align="center" gap={3} wrap="wrap" px={4} py={2.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle" roundedTop="lg">
                  <HStack gap={2}>
                    <Text fontSize="sm" fontWeight="semibold">
                      {tier.label}
                    </Text>
                    {filled > 0 ? (
                      <Badge size="sm" variant="subtle" colorPalette="brand">
                        {filled} of {cells.length} priced
                      </Badge>
                    ) : null}
                  </HStack>
                  <HStack gap={1.5}>
                    <ButtonGroup size="xs" variant="outline" attached>
                      {PRESETS.map((p) => (
                        <Button key={p.value} aria-label={`${tier.label}: set every price to the ${p.label.toLowerCase()} of its range`} onClick={() => applyPreset(cells, p.value, false)}>
                          {p.label}
                        </Button>
                      ))}
                    </ButtonGroup>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      colorPalette="red"
                      aria-label={`${tier.label}: clear every price`}
                      title="Clear prices"
                      disabled={filled === 0}
                      onClick={() => void commit((cur) => cells.reduce((acc, c) => withCell(acc, type, c, null), cur), `Cleared ${tier.label}`)}
                    >
                      <LuTrash2 size={14} />
                    </IconButton>
                  </HStack>
                </Flex>
                <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap={3} p={4}>
                  {cells.map((c) => {
                    const price = priceIn(rules, type, c);
                    return <PriceCell key={`${epoch}:${tier.key}:${c.codes.join("")}:${price}`} cell={c} label={tier.label} value={price} onCommit={(v) => void commit((cur) => withCell(cur, type, c, v))} />;
                  })}
                </SimpleGrid>
              </Box>
            );
          })}
        </Stack>
      )}

      <Stack gap={3} data-testid="custom-ranges">
        <HStack justify="space-between" flexWrap="wrap" gap={2}>
          <Stack gap={0}>
            <Text fontSize="sm" fontWeight="semibold">
              Your own ranges
            </Text>
            <Text fontSize="xs" color="fg.muted">
              {ownRangesHint ?? "For a budget range that is not one of Freelancer's tiers above."}
            </Text>
          </Stack>
          {adding ? null : (
            <Button size="xs" variant="outline" onClick={openAdd}>
              <LuPlus size={13} />
              Add range
            </Button>
          )}
        </HStack>

        {adding ? (
          <Stack gap={4} p={4} borderWidth="1px" borderColor="brand.300" rounded="md" bg="bg.subtle" data-testid="fixed-price-form">
            <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={4}>
              <Field label="Currency">
                <AppNativeSelect aria-label="Currency" value={draft.currencyCode} onChange={(e) => setDraft({ ...draft, currencyCode: e.target.value })}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </AppNativeSelect>
              </Field>
              <Field label="Budget from">
                <UnitNumberInput min={0} unit={draft.currencyCode} aria-label="Budget from" value={draft.min} onValueChange={(v) => setDraft({ ...draft, min: v ?? 0 })} />
              </Field>
              <Field label="Budget to">
                <UnitNumberInput min={0} unit={draft.currencyCode} aria-label="Budget to" value={draft.max} onValueChange={(v) => setDraft({ ...draft, max: v ?? 0 })} />
              </Field>
              <Field label="Bid price">
                <UnitNumberInput min={1} unit={draft.currencyCode} aria-label="Bid price" value={draft.price} onValueChange={(v) => setDraft({ ...draft, price: v ?? 1 })} />
              </Field>
            </SimpleGrid>
            {draftProblem ? (
              <Text fontSize="xs" color="fg.error" role="alert">
                {draftProblem}
              </Text>
            ) : null}
            <HStack gap={2}>
              <Button size="sm" colorPalette="brand" disabled={draftProblem !== null} onClick={() => void addRange()}>
                Save range
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </HStack>
          </Stack>
        ) : null}

        {custom.length === 0 ? (
          adding ? null : (
            <Text fontSize="xs" color="fg.muted">
              None yet.
            </Text>
          )
        ) : (
          <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md">
            <Table.Root size="sm" tableLayout="fixed" minW="580px">
              <Table.Header bg="bg.subtle">
                <Table.Row>
                  <Table.ColumnHeader w="96px">Currency</Table.ColumnHeader>
                  <Table.ColumnHeader>Budget range</Table.ColumnHeader>
                  <Table.ColumnHeader w="170px" textAlign="end">
                    Bid price
                  </Table.ColumnHeader>
                  <Table.ColumnHeader w="96px">
                    <Box srOnly>Actions</Box>
                  </Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {custom.map((r) => {
                  const key = rangeKey(r);
                  const mine = editing !== null && editing.key === key;
                  const label = moneyRange(r.min, r.max, r.currencyCode);
                  return (
                    <Table.Row key={key} data-testid="fixed-price-row">
                      <Table.Cell verticalAlign="middle">
                        <Text fontSize="sm">{r.currencyCode}</Text>
                      </Table.Cell>
                      <Table.Cell verticalAlign="middle">
                        {mine && editing ? (
                          <HStack gap={2}>
                            <UnitNumberInput min={0} aria-label={`${label} from`} value={editing.min} onValueChange={(v) => setEditing({ ...editing, min: v ?? 0 })} />
                            <Text color="fg.muted">–</Text>
                            <UnitNumberInput min={0} aria-label={`${label} to`} value={editing.max} onValueChange={(v) => setEditing({ ...editing, max: v ?? 0 })} />
                          </HStack>
                        ) : (
                          <Text fontSize="sm" className="tabular-nums">
                            {label}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell verticalAlign="middle" textAlign="end">
                        {mine && editing ? (
                          <UnitNumberInput min={1} unit={r.currencyCode} aria-label={`${label} bid price`} value={editing.price} onValueChange={(v) => setEditing({ ...editing, price: v ?? 1 })} />
                        ) : (
                          <Text fontSize="sm" fontWeight="medium" className="tabular-nums">
                            {money(r.price, r.currencyCode)}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell verticalAlign="middle">
                        <HStack gap={0.5} justify="flex-end">
                          {mine ? (
                            <>
                              <IconButton size="xs" variant="ghost" colorPalette="green" aria-label={`Save ${label}`} disabled={rowProblem} onClick={() => void saveRow()}>
                                <LuCheck size={15} />
                              </IconButton>
                              <IconButton size="xs" variant="ghost" aria-label={`Cancel editing ${label}`} onClick={() => setEditing(null)}>
                                <LuX size={15} />
                              </IconButton>
                            </>
                          ) : (
                            <>
                              <IconButton size="xs" variant="ghost" aria-label={`Edit ${label}`} onClick={() => setEditing({ key, min: r.min, max: r.max, price: r.price })}>
                                <LuPencil size={14} />
                              </IconButton>
                              <IconButton size="xs" variant="ghost" colorPalette="red" aria-label={`Remove ${label}`} onClick={() => setRemoving(r)}>
                                <LuTrash2 size={14} />
                              </IconButton>
                            </>
                          )}
                        </HStack>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
        )}
      </Stack>

      <ConfirmDialog
        open={removing !== null}
        title="Remove this price?"
        description={removing ? `Projects in ${moneyRange(removing.min, removing.max, removing.currencyCode)} go back to the next step in the price order.` : undefined}
        confirmLabel="Remove price"
        tone="danger"
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </Stack>
  );
}
