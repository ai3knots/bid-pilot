import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <HStack justify="space-between" align="start" flexWrap="wrap" gap={3} mb={4}>
      <Stack gap={1}>
        <Heading size="lg" letterSpacing="-0.02em" color="fg">
          {title}
        </Heading>
        {description && (
          <Text fontSize="sm" color="fg.muted">
            {description}
          </Text>
        )}
      </Stack>
      {actions}
    </HStack>
  );
}
