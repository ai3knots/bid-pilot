import { Badge, Button, HStack } from "@chakra-ui/react";

export function SaveBar({
  dirty,
  loading,
  onSave,
  onReset,
  saveLabel = "Save",
  resetLabel = "Reset",
  hint,
}: {
  dirty?: boolean;
  loading?: boolean;
  onSave: () => void;
  onReset?: () => void;
  saveLabel?: string;
  resetLabel?: string;
  hint?: string;
}) {
  return (
    <HStack mt={4} gap={3} flexWrap="wrap" align="center">
      <Button
        size="sm"
        colorPalette="brand"
        onClick={onSave}
        loading={loading}
        disabled={dirty === false}
      >
        {saveLabel}
      </Button>
      {onReset ? (
        <Button
          size="sm"
          variant="outline"
          onClick={onReset}
          disabled={loading || dirty === false}
        >
          {resetLabel}
        </Button>
      ) : null}
      {dirty ? (
        <Badge size="sm" variant="subtle" colorPalette="orange">
          {hint ?? "Unsaved changes"}
        </Badge>
      ) : null}
    </HStack>
  );
}
