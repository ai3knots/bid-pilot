import { Card, Skeleton, Stack } from "@chakra-ui/react";

export function CardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Stack gap={3}>
      {Array.from({ length: count }, (_, idx) => (
        <Card.Root key={idx} bg="bg.panel" borderColor="border" shadow="xs">
          <Card.Body p={4}>
            <Stack gap={2.5}>
              <Skeleton height="18px" width="48%" />
              <Skeleton height="14px" width="85%" />
              <Skeleton height="14px" width="68%" />
            </Stack>
          </Card.Body>
        </Card.Root>
      ))}
    </Stack>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Card.Root bg="bg.panel" borderColor="border" shadow="xs">
      <Card.Body p={4}>
        <Stack gap={3}>
          <Skeleton height="20px" width="100%" />
          {Array.from({ length: rows }, (_, idx) => (
            <Skeleton key={idx} height="36px" width="100%" />
          ))}
        </Stack>
      </Card.Body>
    </Card.Root>
  );
}
