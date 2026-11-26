import { Box, Card, Link as ChakraLink, Stack, Text } from "@chakra-ui/react";
import { NavLink } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";
import { settingsGroupsFor } from "../../nav";

export function SettingsRail() {
  const { user } = useAuth();
  const settingsGroups = settingsGroupsFor(user?.role === "admin");
  return (
    <Box
      as="aside"
      w="240px"
      flexShrink={0}
      display={{ base: "none", md: "block" }}
      position="sticky"
      top="76px"
    >
      <Card.Root
        variant="outline"
        bg="bg.panel"
        borderColor="border"
        rounded="md"
        shadow="xs"
      >
        <Card.Body p={3.5}>
          <Stack gap={4}>
            {settingsGroups.map((group, idx) => (
              <Stack key={group.title ?? `group-${idx}`} gap={1}>
                {group.title ? (
                  <Text
                    fontSize="xs"
                    fontWeight="semibold"
                    textTransform="uppercase"
                    letterSpacing="0.05em"
                    color="fg.muted"
                    px={3}
                    pb={0.5}
                  >
                    {group.title}
                  </Text>
                ) : null}
                <Stack gap={0.5}>
                  {group.items.map((item) => (
                    <ChakraLink key={item.to} asChild textDecoration="none" _hover={{ textDecoration: "none" }}>
                      <NavLink to={item.to}>
                        {({ isActive }) => (
                          <Box
                            w="full"
                            px={3}
                            py={2}
                            rounded="md"
                            fontSize="sm"
                            fontWeight={isActive ? "semibold" : "medium"}
                            bg={isActive ? "brand.subtle" : "transparent"}
                            color={isActive ? "brand.fg" : "fg.muted"}
                            _hover={{
                              bg: isActive ? "brand.subtle" : "bg.muted",
                              color: isActive ? "brand.fg" : "fg",
                            }}
                            transition="background 0.12s ease, color 0.12s ease"
                          >
                            {item.label}
                          </Box>
                        )}
                      </NavLink>
                    </ChakraLink>
                  ))}
                </Stack>
              </Stack>
            ))}
          </Stack>
        </Card.Body>
      </Card.Root>
    </Box>
  );
}
