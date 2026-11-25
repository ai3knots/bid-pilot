import { Button, HStack, Text } from "@chakra-ui/react";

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
    <HStack mt={4} gap={3} flexWrap="wrap" className="bp-save-bar">
      <Button colorPalette="teal" onClick={onSave} loading={loading} disabled={dirty === false}>
        {saveLabel}
      </Button>
      {onReset && (
        <Button variant="outline" onClick={onReset} disabled={loading || dirty === false}>
          {resetLabel}
        </Button>
      )}
      {dirty && (
        <Text fontSize="xs" color="orange.600">
          {hint ?? "Unsaved changes"}
        </Text>
      )}
    </HStack>
  );
}
