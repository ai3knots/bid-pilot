import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  IconButton,
  Input,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { LuChevronDown, LuChevronUp, LuFolderKanban, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { TemplateCategory } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { CardSkeleton } from "@/components/ui/loading-skeleton";
import { Switch } from "@/components/ui/switch";
import { toaster } from "@/components/ui/toaster";

export function TemplateCategoriesPage() {
  const { accountId } = useAccount();
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [name, setName] = useState("");
  const [includeInEveryBid, setIncludeInEveryBid] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editInclude, setEditInclude] = useState(true);

  const load = useCallback(async () => {
    if (accountId == null) return;
    setLoading(true);
    try {
      const { data } = await api<TemplateCategory[]>(`/accounts/${accountId}/template-categories`);
      setCategories(data);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load().catch((e) => toaster.create({ title: e instanceof ApiError ? e.message : "Failed", type: "error" }));
  }, [load]);

  const ensureDefaults = async () => {
    if (accountId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/template-categories/defaults`, { method: "POST", json: {} });
      toaster.create({ title: "Default categories ready", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Could not ensure defaults", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (accountId == null || !name.trim()) {
      toaster.create({ title: "Enter a category name", type: "warning" });
      return;
    }
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/template-categories`, {
        method: "POST",
        json: { name: name.trim(), includeInEveryBid },
      });
      setName("");
      setAddOpen(false);
      toaster.create({ title: "Category created", type: "success" });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Create failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (accountId == null || editId == null || !editName.trim()) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/template-categories/${editId}`, {
        method: "PATCH",
        json: { name: editName.trim(), includeInEveryBid: editInclude },
      });
      toaster.create({ title: "Category updated", type: "success" });
      setEditId(null);
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Update failed", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const move = async (id: number, direction: "up" | "down") => {
    if (accountId == null) return;
    try {
      await api(`/accounts/${accountId}/template-categories/${id}/move`, { method: "POST", json: { direction } });
      await load();
    } catch (e) {
      toaster.create({ title: e instanceof ApiError ? e.message : "Move failed", type: "error" });
    }
  };

  const confirmDelete = async () => {
    if (accountId == null || deleteId == null) return;
    setBusy(true);
    try {
      await api(`/accounts/${accountId}/template-categories/${deleteId}`, { method: "DELETE" });
      toaster.create({ title: "Category deleted", type: "success" });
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
        title="Template Categories"
        actions={
          <HStack gap={2} flexWrap="wrap">
            <Button size="sm" variant="outline" loading={busy} onClick={() => void ensureDefaults()}>
              Ensure defaults
            </Button>
            {!addOpen ? (
              <Button size="sm" colorPalette="brand" onClick={() => setAddOpen(true)}>
                <LuPlus size={14} />
                Add Category
              </Button>
            ) : null}
          </HStack>
        }
      />

      {addOpen ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="brand.300" shadow="xs">
          <Card.Header px={5} py={3.5} borderBottomWidth="1px" borderColor="border.muted" bg="bg.subtle">
            <Card.Title fontSize="sm" fontWeight="semibold">
              New category
            </Card.Title>
          </Card.Header>
          <Card.Body p={5}>
            <HStack flexWrap="wrap" gap={4} align="flex-end">
              <Field label="Category name" maxW="280px" flex="1" minW="200px">
                <Input
                  size="sm"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Opening Hook"
                  aria-label="Category name"
                  bg="bg.panel"
                />
              </Field>
              <Switch
                checked={includeInEveryBid}
                onCheckedChange={setIncludeInEveryBid}
              >
                <Text fontSize="sm">Include in every bid</Text>
              </Switch>
              <HStack gap={2}>
                <Button size="sm" colorPalette="brand" loading={busy} onClick={() => void create()}>
                  Add
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setAddOpen(false);
                    setName("");
                  }}
                >
                  Cancel
                </Button>
              </HStack>
            </HStack>
          </Card.Body>
        </Card.Root>
      ) : null}

      {loading && categories.length === 0 ? (
        <CardSkeleton count={3} />
      ) : categories.length === 0 ? (
        <Card.Root variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={6}>
            <EmptyState.Root py={3}>
              <EmptyState.Content>
                <EmptyState.Indicator>
                  <LuFolderKanban />
                </EmptyState.Indicator>
                <EmptyState.Title fontSize="md">No categories yet</EmptyState.Title>
                <EmptyState.Description fontSize="sm">
                  Click Ensure defaults above to seed standard proposal sections, or add a custom category.
                </EmptyState.Description>
              </EmptyState.Content>
            </EmptyState.Root>
          </Card.Body>
        </Card.Root>
      ) : (
        <Stack gap={2.5}>
          {categories.map((c, i) => (
            <Card.Root key={c.id} variant="outline" bg="bg.panel" borderColor="border" shadow="xs">
              <Card.Body p={4}>
                {editId === c.id ? (
                  <HStack flexWrap="wrap" gap={3} align="center">
                    <Input
                      size="sm"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label="Edit category name"
                      maxW="240px"
                      bg="bg.panel"
                    />
                    <Switch checked={editInclude} onCheckedChange={setEditInclude}>
                      <Text fontSize="sm">Include in every bid</Text>
                    </Switch>
                    <HStack gap={2} ml="auto">
                      <Button size="xs" colorPalette="brand" loading={busy} onClick={() => void saveEdit()}>
                        Save
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => setEditId(null)}>
                        Cancel
                      </Button>
                    </HStack>
                  </HStack>
                ) : (
                  <HStack justify="space-between" flexWrap="wrap" gap={3}>
                    <HStack gap={2.5} flexWrap="wrap">
                      <Badge size="xs" variant="outline" className="tabular-nums">
                        #{c.priority}
                      </Badge>
                      <Text fontSize="sm" fontWeight="semibold" color="fg">
                        {c.name}
                      </Text>
                      <Badge
                        size="xs"
                        variant="subtle"
                        colorPalette={c.includeInEveryBid ? "brand" : "gray"}
                      >
                        {c.includeInEveryBid ? "Included in every bid" : "Only when skills match"}
                      </Badge>
                    </HStack>
                    <HStack gap={1.5}>
                      <IconButton
                        size="xs"
                        variant="outline"
                        aria-label={`Move ${c.name} up`}
                        disabled={i === 0}
                        onClick={() => void move(c.id, "up")}
                      >
                        <LuChevronUp size={14} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        variant="outline"
                        aria-label={`Move ${c.name} down`}
                        disabled={i === categories.length - 1}
                        onClick={() => void move(c.id, "down")}
                      >
                        <LuChevronDown size={14} />
                      </IconButton>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setEditId(c.id);
                          setEditName(c.name);
                          setEditInclude(c.includeInEveryBid);
                        }}
                      >
                        <LuPencil size={12} />
                        Edit
                      </Button>
                      <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(c.id)}>
                        <LuTrash2 size={12} />
                        Delete
                      </Button>
                    </HStack>
                  </HStack>
                )}
              </Card.Body>
            </Card.Root>
          ))}
        </Stack>
      )}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete category?"
        description="Templates in this category must be removed or reassigned first if the API rejects the delete."
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Stack>
  );
}
