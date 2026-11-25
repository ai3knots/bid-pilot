import { Button, HStack, Input, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { TemplateCategory } from "@/api/types";
import { PageHeader } from "@/components/layout/PageHeader";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Surface } from "@/components/ui/surface";
import { toaster } from "@/components/ui/toaster";

export function TemplateCategoriesPage() {
  const { accountId } = useAccount();
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [name, setName] = useState("");
  const [includeInEveryBid, setIncludeInEveryBid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editInclude, setEditInclude] = useState(true);

  const load = useCallback(async () => {
    if (accountId == null) return;
    const { data } = await api<TemplateCategory[]>(`/accounts/${accountId}/template-categories`);
    setCategories(data);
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

  if (accountId == null) return <Text>Select an account.</Text>;

  return (
    <>
      <PageHeader
        title="Template Categories"
        description="Paragraph order for assembled proposals. Move up/down to change bid text order."
        actions={
          <Button size="sm" variant="outline" loading={busy} onClick={() => void ensureDefaults()}>
            Ensure defaults
          </Button>
        }
      />

      <Surface mb={4}>
        <Text fontWeight="600" mb={2}>
          New category
        </Text>
        <HStack flexWrap="wrap" gap={3} mb={2}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Category name" aria-label="Category name" maxW="280px" />
          <Checkbox checked={includeInEveryBid} onCheckedChange={(d) => setIncludeInEveryBid(!!d.checked)}>
            Include in every bid
          </Checkbox>
          <Button colorPalette="teal" loading={busy} onClick={() => void create()}>
            Add
          </Button>
        </HStack>
      </Surface>

      {categories.length === 0 && (
        <Text color="fg.muted" mb={3}>
          No categories yet. Click Ensure defaults or add one above.
        </Text>
      )}

      {categories.map((c, i) => (
        <Surface key={c.id} mb={2}>
          {editId === c.id ? (
            <HStack flexWrap="wrap" gap={2}>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} aria-label="Edit category name" maxW="240px" />
              <Checkbox checked={editInclude} onCheckedChange={(d) => setEditInclude(!!d.checked)}>
                Include in every bid
              </Checkbox>
              <Button size="sm" colorPalette="teal" loading={busy} onClick={() => void saveEdit()}>
                Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditId(null)}>
                Cancel
              </Button>
            </HStack>
          ) : (
            <HStack justify="space-between" flexWrap="wrap" gap={2}>
              <div>
                <Text fontWeight="600">
                  {c.priority}. {c.name}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {c.includeInEveryBid ? "Included in every bid" : "Only when skills match"}
                </Text>
              </div>
              <HStack>
                <Button size="xs" variant="outline" disabled={i === 0} onClick={() => void move(c.id, "up")}>
                  Up
                </Button>
                <Button size="xs" variant="outline" disabled={i === categories.length - 1} onClick={() => void move(c.id, "down")}>
                  Down
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setEditId(c.id);
                    setEditName(c.name);
                    setEditInclude(c.includeInEveryBid);
                  }}
                >
                  Edit
                </Button>
                <Button size="xs" variant="outline" colorPalette="red" onClick={() => setDeleteId(c.id)}>
                  Delete
                </Button>
              </HStack>
            </HStack>
          )}
        </Surface>
      ))}

      <ConfirmDialog
        open={deleteId != null}
        title="Delete category?"
        description="Templates in this category must be removed or reassigned first if the API rejects the delete."
        confirmLabel="Delete"
        loading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
