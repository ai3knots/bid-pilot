import { Button, HStack, Text } from "@chakra-ui/react";
import { useEffect } from "react";

/** Lightweight confirm dialog (no Chakra Dialog dependency). Escape / backdrop cancel. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div className="bp-modal-backdrop" role="presentation" onClick={() => !loading && onCancel()}>
      <div
        className="bp-modal bp-modal--confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="bp-confirm-title"
        aria-describedby={description ? "bp-confirm-desc" : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <Text id="bp-confirm-title" fontWeight="700" mb={2}>
          {title}
        </Text>
        {description && (
          <Text id="bp-confirm-desc" fontSize="sm" color="fg.muted" mb={4}>
            {description}
          </Text>
        )}
        <HStack justify="flex-end" gap={2}>
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button colorPalette={tone === "danger" ? "red" : "teal"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </HStack>
      </div>
    </div>
  );
}
