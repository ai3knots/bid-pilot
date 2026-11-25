import { Box, type BoxProps } from "@chakra-ui/react";

/** White elevated panel used for cards, forms, and settings blocks. */
export function Surface({ children, ...props }: BoxProps) {
  return (
    <Box
      bg="bg.panel"
      color="fg"
      borderWidth="1px"
      borderColor="border"
      rounded="md"
      shadow="xs"
      p={4}
      {...props}
    >
      {children}
    </Box>
  );
}
