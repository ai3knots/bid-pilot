import { Button, Dialog, Portal, Text } from "@chakra-ui/react";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  loading,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog.Root
      open={open}
      role="alertdialog"
      placement="center"
      onOpenChange={(details) => {
        if (!details.open && !loading) {
          onCancel();
        }
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content maxW="440px" mx={4} overscrollBehavior="contain">
            <Dialog.Header px={6} pt={5} pb={description ? 2 : 3}>
              <Dialog.Title fontSize="md" fontWeight="semibold">
                {title}
              </Dialog.Title>
            </Dialog.Header>
            {description ? (
              <Dialog.Body px={6} pt={0} pb={4}>
                <Text fontSize="sm" color="fg.muted" lineHeight="1.55">
                  {description}
                </Text>
              </Dialog.Body>
            ) : null}
            <Dialog.Footer px={6} pb={5} pt={2}>
              <Button
                variant="outline"
                size="sm"
                onClick={onCancel}
                disabled={loading}
              >
                {cancelLabel}
              </Button>
              <Button
                colorPalette={tone === "danger" ? "red" : "brand"}
                size="sm"
                onClick={onConfirm}
                loading={loading}
              >
                {confirmLabel}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
