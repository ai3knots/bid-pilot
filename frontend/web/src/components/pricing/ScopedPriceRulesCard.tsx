import { Accordion, Badge, Button, Card, Combobox, EmptyState, Flex, HStack, IconButton, Portal, SegmentGroup, Spinner, Stack, Tag, Text, Wrap, useFilter, useListCollection } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuLayers, LuPlus, LuRefreshCw, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { AccountSkill, BudgetTier, PriceCategories, ScopedPriceRule } from "@/api/types";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { AppNativeSelect } from "@/components/ui/native-select";
import { toaster } from "@/components/ui/toaster";
import { useSkillSets } from "@/hooks/useSkillSets";
import { FixedPriceEditor } from "./FixedPriceEditor";
import { type Commit, type FixedRule, order } from "./fixedPrices";
import { SaveStatus } from "./SaveStatus";
import { useSaveQueue } from "./useSaveQueue";

type Scope = "skill" | "skill_set" | "category";
const SCOPE_WORD: Record<Scope, string> = { skill: "Skill", skill_set: "Skill set", category: "Category" };
const SCOPE_PALETTE: Record<Scope, string> = { skill: "brand", skill_set: "purple", category: "blue" };

interface Target {
  scope: Scope;
  id: number;
  label: string;
}
interface Option {
  value: string;
  label: string;
  hint: string;
  disabled: boolean;
}

const targetKey = (t: Pick<Target, "scope" | "id">) => `${t.scope}:${t.id}`;
const idOfRule = (r: ScopedPriceRule): number | null => (r.scope === "skill" ? r.skillId : r.scope === "skill_set" ? r.skillSetId : r.categoryId);
const ruleTarget = (r: ScopedPriceRule): Target => ({ scope: r.scope, id: idOfRule(r) ?? 0, label: r.label });
const isOf = (t: Target) => (r: ScopedPriceRule) => r.scope === t.scope && idOfRule(r) === t.id;
const toFixed = (r: ScopedPriceRule): FixedRule => ({ projectType: r.projectType, currencyCode: r.currencyCode, min: r.budgetMin, max: r.budgetMax, price: r.price });
const fromFixed = (f: FixedRule, t: Target): ScopedPriceRule => ({
  scope: t.scope,
  skillId: t.scope === "skill" ? t.id : null,
  skillSetId: t.scope === "skill_set" ? t.id : null,
  categoryId: t.scope === "category" ? t.id : null,
  label: t.label,
  projectType: f.projectType,
  currencyCode: f.currencyCode,
  budgetMin: f.min,
  budgetMax: f.max,
  price: f.price,
});
const ruleKey = (r: ScopedPriceRule) => `${targetKey(ruleTarget(r))}:${r.projectType}:${r.currencyCode}:${r.budgetMin}:${r.budgetMax}`;
const normalize = (list: ScopedPriceRule[]): ScopedPriceRule[] => {
  const seen = new Set<string>();
  return list
    .filter((r) => (seen.has(ruleKey(r)) ? false : (seen.add(ruleKey(r)), true)))
    .sort((a, b) => a.scope.localeCompare(b.scope) || a.label.localeCompare(b.label) || order(toFixed(a), toFixed(b)));
};
const sortTargets = (a: Target, b: Target) => a.scope.localeCompare(b.scope) || a.label.localeCompare(b.label);

/**
 * Fixed prices for one skill, one skill set or one Freelancer category: the first three steps of the price order. A skill, skill set or
 * category you add gets the same price grid as the fixed prices for all projects; a bid built around that skill (or around any skill in
 * that skill set, or of that category) uses it when the project's budget falls inside one of its ranges. A skill set has one price list
 * for all of its skills, which follows the set: a skill added to it is priced by it too, and a skill's own price still comes first. Every change is saved as soon as a field is left. Freelancer's
 * categories load by themselves the first time they are needed.
 */
export function ScopedPriceRulesCard() {
  const { accountId } = useAccount();
  const [loaded, setLoaded] = useState(false);
  const [tiers, setTiers] = useState<BudgetTier[]>([]);
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [categories, setCategories] = useState<PriceCategories>({ syncedAt: null, categories: [] });
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const attemptedCategories = useRef(false);

  const [pinned, setPinned] = useState<Target[]>([]); // targets that stay listed even while they hold no price
  const [open, setOpen] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [scope, setScope] = useState<Scope>("skill");
  const [picked, setPicked] = useState<string[]>([]); // skill ids or category ids; a category is picked one at a time
  const [copyFrom, setCopyFrom] = useState(""); // a listed target whose prices the new ones start with
  const skillSets = useSkillSets(accountId);
  const [removing, setRemoving] = useState<Target | null>(null);

  const fail = (e: unknown, fallback: string) => toaster.create({ title: e instanceof ApiError ? e.message : fallback, type: "error" });

  const fetchRules = useCallback(async () => normalize((await api<ScopedPriceRule[]>(`/accounts/${accountId}/pricing/scoped-rules`)).data), [accountId]);
  const queue = useSaveQueue<ScopedPriceRule>({
    normalize,
    reload: fetchRules,
    save: async (next) => {
      const rules = next.map((r) => ({
        scope: r.scope,
        ...(r.scope === "skill" ? { skillId: r.skillId, label: r.label } : r.scope === "skill_set" ? { skillSetId: r.skillSetId } : { categoryId: r.categoryId }),
        projectType: r.projectType,
        currencyCode: r.currencyCode,
        budgetMin: r.budgetMin,
        budgetMax: r.budgetMax,
        price: r.price,
      }));
      await api(`/accounts/${accountId}/pricing/scoped-rules`, { method: "PUT", json: { rules } });
    },
  });
  const { reset } = queue;

  const loadCategories = useCallback(
    async (quiet: boolean) => {
      if (accountId == null) return;
      attemptedCategories.current = true;
      setLoadingCategories(true);
      setCategoriesFailed(false);
      try {
        const res = await api<PriceCategories>(`/accounts/${accountId}/pricing/categories/refresh`, { method: "POST" });
        setCategories(res.data);
        if (!quiet) toaster.create({ title: `Reloaded ${res.data.categories.length} categories from Freelancer`, type: "success" });
      } catch (e) {
        setCategoriesFailed(true);
        if (!quiet) fail(e, "Could not load the categories");
      } finally {
        setLoadingCategories(false);
      }
    },
    [accountId],
  );

  useEffect(() => {
    if (accountId == null) return;
    attemptedCategories.current = false;
    setLoaded(false);
    void Promise.all([fetchRules(), api<PriceCategories>(`/accounts/${accountId}/pricing/categories`), api<AccountSkill[]>(`/accounts/${accountId}/skills`), api<BudgetTier[]>(`/accounts/${accountId}/pricing/budget-tiers`)])
      .then(([list, c, s, bt]) => {
        reset(list);
        setCategories(c.data);
        setSkills(s.data.filter((x) => x.state === "included"));
        setTiers(bt.data);
        setLoaded(true);
        // Nothing cached yet: read Freelancer's categories now, so they are ready by the time Category is chosen.
        if (c.data.categories.length === 0 && !attemptedCategories.current) void loadCategories(true);
      })
      .catch((e) => fail(e, "Could not load the skill and category prices"));
  }, [accountId, fetchRules, reset, loadCategories]);

  const targets = useMemo(() => {
    const byKey = new Map<string, Target>();
    for (const t of pinned) byKey.set(targetKey(t), t);
    for (const r of queue.rules) byKey.set(targetKey(ruleTarget(r)), ruleTarget(r));
    return [...byKey.values()].sort(sortTargets);
  }, [pinned, queue.rules]);
  const listed = useMemo(() => new Set(targets.map(targetKey)), [targets]);

  const options: Option[] = useMemo(() => {
    if (scope === "skill_set") {
      return [...skillSets]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => ({ value: String(x.id), label: x.name, hint: listed.has(`skill_set:${x.id}`) ? "already added" : `${x.skills.length} ${x.skills.length === 1 ? "skill" : "skills"}`, disabled: listed.has(`skill_set:${x.id}`) }));
    }
    if (scope === "skill") {
      return [...skills]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({ value: String(s.skillId), label: s.name, hint: listed.has(`skill:${s.skillId}`) ? "already added" : "", disabled: listed.has(`skill:${s.skillId}`) }));
    }
    return categories.categories.map((c) => ({ value: String(c.id), label: c.name, hint: listed.has(`category:${c.id}`) ? "already added" : `${c.skillCount} skills`, disabled: listed.has(`category:${c.id}`) }));
  }, [scope, skills, skillSets, categories, listed]);

  const { contains } = useFilter({ sensitivity: "base" });
  const { collection, filter, set } = useListCollection<Option>({ initialItems: [], filter: contains, itemToString: (o) => o.label, itemToValue: (o) => o.value });
  useEffect(() => set(options), [options, set]);

  const openForm = () => {
    setAdding(true);
    setScope("skill");
    setPicked([]);
    setCopyFrom("");
  };
  const chooseScope = (next: Scope) => {
    setScope(next);
    setPicked([]);
    if (next === "category" && categories.categories.length === 0 && !loadingCategories && !attemptedCategories.current) void loadCategories(true);
  };

  /** Adds every picked skill (or the picked category) as a target. With a source chosen, each new target starts with that target's prices. */
  const addTargets = async () => {
    if (picked.length === 0) return;
    const chosen: Target[] = picked.map((v) => ({ scope, id: Number(v), label: options.find((o) => o.value === v)?.label ?? `#${v}` }));
    const fresh = chosen.filter((t) => !listed.has(targetKey(t)));
    const source = copyFrom ? targets.find((t) => targetKey(t) === copyFrom) : undefined;
    setPinned((p) => [...p.filter((x) => !fresh.some((t) => targetKey(t) === targetKey(x))), ...fresh]);
    setOpen((o) => (fresh.length === 1 ? [...new Set([...o, targetKey(fresh[0]!)])] : o)); // one new target opens; several stay folded
    setAdding(false);
    if (source && fresh.length > 0) {
      await queue.commit((cur) => {
        const base = cur.filter(isOf(source)).map(toFixed);
        return [...cur, ...fresh.flatMap((t) => base.map((f) => fromFixed(f, t)))];
      }, `Copied the prices of ${source.label} to ${fresh.length === 1 ? fresh[0]!.label : `${fresh.length} skills`}`);
    }
  };

  const skillCountOf = (t: Target): number | null => (t.scope === "skill_set" ? (skillSets.find((x) => x.id === t.id)?.skills.length ?? null) : null);
  const sourceTargets = useMemo(() => targets.filter((t) => queue.rules.some(isOf(t))), [targets, queue.rules]);

  /** The commit the price grid of one target uses: it edits that target's own prices and leaves every other target's alone. */
  const commitFor =
    (t: Target): Commit =>
    (mutate, message) => {
      setPinned((p) => (p.some((x) => targetKey(x) === targetKey(t)) ? p : [...p, t]));
      return queue.commit((cur) => {
        const mine = cur.filter(isOf(t)).map(toFixed);
        return [...cur.filter((r) => !isOf(t)(r)), ...mutate(mine).map((f) => fromFixed(f, t))];
      }, message);
    };

  const confirmRemove = async () => {
    if (!removing) return;
    const gone = removing;
    setRemoving(null);
    setPinned((p) => p.filter((x) => targetKey(x) !== targetKey(gone)));
    setOpen((o) => o.filter((k) => k !== targetKey(gone)));
    if (queue.rules.some(isOf(gone))) await queue.commit((cur) => cur.filter((r) => !isOf(gone)(r)), `Removed the prices for ${gone.label}`);
  };

  if (accountId == null) return null;

  return (
    <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs" data-testid="scoped-price-rules">
      <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
        <HStack justify="space-between" align="flex-start" flexWrap="wrap" gap={2} w="full">
          <Stack gap={0.5}>
            <Card.Title fontSize="sm" fontWeight="semibold">
              Skill, skill set and category prices
            </Card.Title>
            <Text fontSize="xs" color="fg.muted">
              Set your own fixed prices for a skill, a whole skill set or a whole category, for example to bid higher on a specialised skill. These are tried first.
            </Text>
          </Stack>
          <HStack gap={3}>
            <SaveStatus status={queue.status} testId="scoped-prices-status" />
            {adding ? null : (
              <Button size="xs" colorPalette="brand" onClick={openForm}>
                <LuPlus size={13} />
                Add skill, skill set or category
              </Button>
            )}
          </HStack>
        </HStack>
      </Card.Header>

      <Card.Body p={5}>
        <Stack gap={4}>
          {adding ? (
            <Stack gap={4} p={4} borderWidth="1px" borderColor="brand.300" rounded="md" bg="bg.subtle" data-testid="scoped-rule-form">
              <HStack gap={3} flexWrap="wrap" align="center">
                <SegmentGroup.Root size="sm" value={scope} onValueChange={(d) => (d.value === "skill" || d.value === "skill_set" || d.value === "category") && chooseScope(d.value)}>
                  <SegmentGroup.Indicator />
                  <SegmentGroup.Item value="skill">
                    <SegmentGroup.ItemText>Skill</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                  <SegmentGroup.Item value="skill_set">
                    <SegmentGroup.ItemText>Skill set</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                  <SegmentGroup.Item value="category">
                    <SegmentGroup.ItemText>Category</SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                </SegmentGroup.Root>
                {scope === "category" ? (
                  <IconButton size="xs" variant="ghost" aria-label="Reload Freelancer categories" title="Reload Freelancer categories" loading={loadingCategories} onClick={() => void loadCategories(false)}>
                    <LuRefreshCw size={14} />
                  </IconButton>
                ) : null}
              </HStack>

              <Field label={scope === "skill" ? "Skills" : SCOPE_WORD[scope]} maxW="460px" helperText={scope === "skill_set" ? "One price list for every skill in the set, now and after you add skills to it. A skill with its own price keeps it." : undefined}>
                <Combobox.Root
                  key={scope}
                  collection={collection}
                  multiple={scope === "skill"}
                  closeOnSelect={scope !== "skill"}
                  value={picked}
                  onValueChange={(e) => setPicked(scope === "skill" ? e.value : e.value.slice(0, 1))}
                  onInputValueChange={(e) => filter(e.inputValue)}
                  openOnClick
                  positioning={{ sameWidth: true }}
                  width="full"
                >
                  <Combobox.Control>
                    <Combobox.Input placeholder={scope === "skill" ? (picked.length ? "Add more skills" : "Search your skills") : scope === "skill_set" ? "Search your skill sets" : loadingCategories ? "Loading categories" : "Search categories"} aria-label={SCOPE_WORD[scope]} />
                    <Combobox.IndicatorGroup>
                      {scope === "category" && loadingCategories ? <Spinner size="xs" /> : null}
                      <Combobox.ClearTrigger />
                      <Combobox.Trigger />
                    </Combobox.IndicatorGroup>
                  </Combobox.Control>
                  <Portal>
                    <Combobox.Positioner>
                      <Combobox.Content>
                        <Combobox.Empty>{scope === "category" ? (loadingCategories ? "Loading categories…" : categoriesFailed ? "Could not load categories. Use the reload button." : "No categories match.") : scope === "skill_set" ? (skillSets.length === 0 ? "No skill sets yet. Create one under Skill Sets." : "No skill sets match.") : "No skills match."}</Combobox.Empty>
                        {collection.items.map((item) => (
                          <Combobox.Item item={item} key={item.value}>
                            <Text flex="1" truncate>
                              {item.label}
                            </Text>
                            {item.hint ? (
                              <Text as="span" fontSize="xs" color="fg.muted" className="tabular-nums">
                                {item.hint}
                              </Text>
                            ) : null}
                            <Combobox.ItemIndicator />
                          </Combobox.Item>
                        ))}
                      </Combobox.Content>
                    </Combobox.Positioner>
                  </Portal>
                </Combobox.Root>
              </Field>

              {scope === "skill" && picked.length > 0 ? (
                <Stack gap={1.5} data-testid="scoped-picked">
                  <HStack justify="space-between" gap={2}>
                    <Text fontSize="xs" color="fg.muted" className="tabular-nums">
                      {picked.length} {picked.length === 1 ? "skill" : "skills"} selected
                    </Text>
                    <Button type="button" size="2xs" variant="ghost" onClick={() => setPicked([])}>
                      Clear
                    </Button>
                  </HStack>
                  <Wrap gap={1.5} maxH="132px" overflowY="auto">
                    {picked.map((v) => (
                      <Tag.Root key={v} size="sm" variant="subtle" colorPalette="brand">
                        <Tag.Label>{options.find((o) => o.value === v)?.label ?? v}</Tag.Label>
                        <Tag.EndElement>
                          <Tag.CloseTrigger aria-label={`Remove ${options.find((o) => o.value === v)?.label ?? v}`} onClick={() => setPicked((p) => p.filter((x) => x !== v))} />
                        </Tag.EndElement>
                      </Tag.Root>
                    ))}
                  </Wrap>
                </Stack>
              ) : null}

              {sourceTargets.length > 0 ? (
                <Field label="Start with the prices of" helperText={picked.length > 1 ? "Every skill you add gets a copy of these prices, which you can then change one by one." : "Optional. The new price list starts as a copy of these prices."} maxW="460px">
                  <AppNativeSelect aria-label="Start with the prices of" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                    <option value="">Nothing, start empty</option>
                    {sourceTargets.map((t) => (
                      <option key={targetKey(t)} value={targetKey(t)}>
                        {t.label}
                      </option>
                    ))}
                  </AppNativeSelect>
                </Field>
              ) : null}

              <HStack gap={2}>
                <Button size="sm" colorPalette="brand" disabled={picked.length === 0} onClick={() => void addTargets()}>
                  {scope === "skill" && picked.length > 1 ? `Add ${picked.length} skills` : "Add"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
              </HStack>
            </Stack>
          ) : null}

          {!loaded ? null : targets.length === 0 ? (
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuLayers />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="sm">No skill, skill set or category prices</EmptyState.Title>
                <EmptyState.Description fontSize="xs">Every bid uses the fixed prices for all projects below, or the default formula. Add a skill, a skill set or a category to price it separately.</EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          ) : (
            <Accordion.Root multiple collapsible lazyMount unmountOnExit value={open} onValueChange={(e) => setOpen(e.value)} variant="outline" data-testid="scoped-targets">
              {targets.map((t) => {
                const mine = queue.rules.filter(isOf(t));
                return (
                  <Accordion.Item key={targetKey(t)} value={targetKey(t)} data-testid="scoped-target">
                    <Flex align="center" gap={1} pe={2}>
                      <Accordion.ItemTrigger flex="1" py={3} aria-label={`${SCOPE_WORD[t.scope]} ${t.label}`}>
                        <HStack gap={3} flex="1" minW={0} textAlign="start">
                          <Badge size="sm" variant="subtle" colorPalette={SCOPE_PALETTE[t.scope]} flexShrink={0}>
                            {SCOPE_WORD[t.scope]}
                          </Badge>
                          <Text fontSize="sm" fontWeight="medium" truncate>
                            {t.label}
                          </Text>
                          <Text fontSize="xs" color="fg.muted" flexShrink={0} className="tabular-nums">
                            {skillCountOf(t) === null ? "" : `${skillCountOf(t)} ${skillCountOf(t) === 1 ? "skill" : "skills"} · `}
                            {mine.length === 0 ? "no prices yet" : mine.length === 1 ? "1 price" : `${mine.length} prices`}
                          </Text>
                        </HStack>
                        <Accordion.ItemIndicator />
                      </Accordion.ItemTrigger>
                      <IconButton size="xs" variant="ghost" colorPalette="red" aria-label={`Remove ${t.label} and its prices`} title="Remove" onClick={() => setRemoving(t)}>
                        <LuTrash2 size={14} />
                      </IconButton>
                    </Flex>
                    <Accordion.ItemContent>
                      <Accordion.ItemBody pb={5}>
                        {t.scope === "skill_set" ? (
                          <Text fontSize="xs" color="fg.muted" mb={3} data-testid="skill-set-target-note">
                            Applies to every skill in {t.label}, including skills you add to it later. A skill with its own price keeps that price.
                          </Text>
                        ) : null}
                        <FixedPriceEditor
                          rules={mine.map(toFixed)}
                          tiers={tiers}
                          loaded={loaded}
                          commit={commitFor(t)}
                          epoch={queue.epoch}
                          ownRangesHint={`For a budget range that is not one of Freelancer's tiers above, for ${t.scope === "skill_set" ? `every skill in ${t.label}` : `${t.label} only`}.`}
                        />
                      </Accordion.ItemBody>
                    </Accordion.ItemContent>
                  </Accordion.Item>
                );
              })}
            </Accordion.Root>
          )}
        </Stack>
      </Card.Body>

      <ConfirmDialog
        open={removing !== null}
        title={removing ? `Remove ${removing.label}?` : "Remove?"}
        description="All its fixed prices are deleted. Bids for it go back to the next step in the price order."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </Card.Root>
  );
}
