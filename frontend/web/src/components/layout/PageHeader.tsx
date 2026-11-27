import { Flex, Heading, HStack } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: string;
  actions?: ReactNode;
}

export function PageHeader({ title, actions }: PageHeaderProps) {
  return (
    <Flex
      direction={{ base: "column", md: "row" }}
      align={{ base: "flex-start", md: "center" }}
      justify="space-between"
      gap={4}
      pb={1}
    >
      <Heading as="h1" size="xl" fontWeight="semibold" letterSpacing="-0.02em" color="fg" minW="0">
        {title}
      </Heading>
      {actions ? (
        <HStack gap={2} flexWrap="wrap" flexShrink={0}>
          {actions}
        </HStack>
      ) : null}
    </Flex>
  );
}
