import { Alert } from "@chakra-ui/react";
import type { ReactNode } from "react";

export function SettingsNotice({ children }: { children: ReactNode }) {
  return (
    <Alert.Root status="warning" variant="subtle" rounded="md" borderWidth="1px" borderColor="orange.200">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description fontSize="sm">{children}</Alert.Description>
      </Alert.Content>
    </Alert.Root>
  );
}
