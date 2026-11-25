import { Flex, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, description, actions }: PageHeaderProps) {
  const sub = subtitle ?? description;
  return (
    <Flex
      direction={{ base: "column", md: "row" }}
      align={{ base: "flex-start", md: "center" }}
      justify="space-between"
      gap={4}
      pb={1}
    >
      <Stack gap={1} minW="0">
        <Heading as="h1" size="xl" fontWeight="semibold" letterSpacing="-0.02em" color="fg">
          {title}
        </Heading>
        {sub ? (
          <Text fontSize="sm" color="fg.muted">
            {sub}
          </Text>
        ) : null}
      </Stack>
      {actions ? (
        <HStack gap={2} flexWrap="wrap" flexShrink={0}>
          {actions}
        </HStack>
      ) : null}
    </Flex>
  );
}
