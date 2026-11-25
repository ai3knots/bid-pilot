import { Card, type CardRootProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface SurfaceProps extends Omit<CardRootProps, "children"> {
  children: ReactNode;
  p?: number | string;
}

export function Surface({ children, p = 4, ...rest }: SurfaceProps) {
  return (
    <Card.Root
      variant="outline"
      bg="bg.panel"
      borderColor="border"
      rounded="md"
      shadow="xs"
      {...rest}
    >
      <Card.Body p={p}>{children}</Card.Body>
    </Card.Root>
  );
}
