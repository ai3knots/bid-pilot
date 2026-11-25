import {
  Badge,
  Box,
  Button,
  ButtonGroup,
  HStack,
  Input,
  InputGroup,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuSearch } from "react-icons/lu";
import { Switch } from "./switch";

export interface ToggleItem {
  id: string;
  label: string;
  sub?: string;
  on: boolean;
}

export interface ToggleGridProps {
  items: ToggleItem[];
  onChange: (id: string, on: boolean) => void;
  searchPlaceholder?: string;
  showSearch?: boolean;
  bulk?: boolean;
}

export function ToggleGrid({
  items,
  onChange,
  searchPlaceholder = "Filter...",
  showSearch = true,
  bulk = true,
}: ToggleGridProps) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        (it.sub && it.sub.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const activeCount = useMemo(
    () => items.reduce((acc, it) => acc + (it.on ? 1 : 0), 0),
    [items],
  );

  function setAll(on: boolean) {
    for (const it of visible) {
      if (it.on !== on) onChange(it.id, on);
    }
  }

  return (
    <Stack gap={3}>
      {showSearch || bulk ? (
        <HStack justify="space-between" gap={3} flexWrap="wrap">
          {showSearch ? (
            <InputGroup
              maxW="260px"
              startElement={<LuSearch size={14} />}
            >
              <Input
                size="sm"
                placeholder={searchPlaceholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                bg="bg.panel"
              />
            </InputGroup>
          ) : (
            <Box />
          )}
          <HStack gap={2} flexWrap="wrap">
            <Badge variant="subtle" colorPalette="brand" className="tabular-nums">
              {activeCount} / {items.length} active
            </Badge>
            {bulk ? (
              <ButtonGroup size="xs" variant="outline">
                <Button onClick={() => setAll(true)}>Activate all</Button>
                <Button onClick={() => setAll(false)}>Deactivate all</Button>
              </ButtonGroup>
            ) : null}
          </HStack>
        </HStack>
      ) : null}

      <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap={2.5}>
        {visible.map((it) => (
          <HStack
            key={it.id}
            justify="space-between"
            gap={3}
            px={3}
            py={2.5}
            rounded="md"
            borderWidth="1px"
            borderColor={it.on ? "brand.300" : "border.muted"}
            bg={it.on ? "brand.subtle" : "bg.panel"}
            transition="background 0.15s ease, border-color 0.15s ease"
          >
            <Stack gap={0} minW="0">
              <Text
                fontSize="sm"
                fontWeight="medium"
                color="fg"
                truncate
              >
                {it.label}
              </Text>
              {it.sub ? (
                <Text fontSize="xs" color="fg.muted" truncate>
                  {it.sub}
                </Text>
              ) : null}
            </Stack>
            <Switch
              checked={it.on}
              onCheckedChange={(next) => onChange(it.id, next)}
              aria-label={it.label}
            />
          </HStack>
        ))}
      </SimpleGrid>
    </Stack>
  );
}
