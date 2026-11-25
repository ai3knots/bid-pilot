import { Box, Text, VStack } from "@chakra-ui/react";
import { NavLink } from "react-router-dom";
import { settingsGroups } from "@/nav";

export function SettingsRail() {
  return (
    <Box
      as="nav"
      aria-label="Settings"
      w={{ base: "100%", md: "240px" }}
      flexShrink={0}
      bg="bg.panel"
      borderWidth="1px"
      borderColor="border"
      rounded="md"
      p={3}
      className="bp-settings-rail"
    >
      <Text fontWeight="700" fontSize="sm" mb={3} color="fg">
        Settings
      </Text>
      <VStack align="stretch" gap={4}>
        {settingsGroups.map((group, gi) => (
          <Box key={gi}>
            {group.title && (
              <Text fontSize="xs" fontWeight="700" color="fg.subtle" mb={1} px={2}>
                {group.title}
              </Text>
            )}
            <VStack align="stretch" gap={0.5}>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => (isActive ? "bp-settings-link bp-settings-link--active" : "bp-settings-link")}
                >
                  {item.label}
                </NavLink>
              ))}
            </VStack>
          </Box>
        ))}
      </VStack>
    </Box>
  );
}
