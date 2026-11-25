import { Box, Button, Card, Flex } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface SettingsCardProps {
  title: string;
  children: ReactNode;
  onSubmit?: () => void;
  submitLabel?: string;
  submitting?: boolean;
  footerLeft?: ReactNode;
}

export function SettingsCard({
  title,
  children,
  onSubmit,
  submitLabel = "Submit",
  submitting,
  footerLeft,
}: SettingsCardProps) {
  return (
    <Card.Root
      as={onSubmit ? "form" : "section"}
      onSubmit={
        onSubmit
          ? (e) => {
              e.preventDefault();
              onSubmit();
            }
          : undefined
      }
      variant="outline"
      bg="bg.panel"
      borderColor="border"
      rounded="md"
      shadow="xs"
    >
      <Card.Header
        px={5}
        py={3.5}
        borderBottomWidth="1px"
        borderColor="border.muted"
        bg="bg.subtle"
      >
        <Card.Title as="h2" fontSize="sm" fontWeight="semibold" color="fg">
          {title}
        </Card.Title>
      </Card.Header>
      <Card.Body px={5} py={4}>
        {children}
      </Card.Body>
      {onSubmit || footerLeft ? (
        <Card.Footer
          px={5}
          py={3}
          borderTopWidth="1px"
          borderColor="border.muted"
          bg="bg.subtle"
          justifyContent="space-between"
          flexWrap="wrap"
          gap={3}
        >
          <Box>{footerLeft}</Box>
          {onSubmit ? (
            <Flex justify="flex-end">
              <Button
                type="submit"
                size="sm"
                colorPalette="brand"
                loading={submitting}
              >
                {submitLabel}
              </Button>
            </Flex>
          ) : null}
        </Card.Footer>
      ) : null}
    </Card.Root>
  );
}
