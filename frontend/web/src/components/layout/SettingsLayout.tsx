import { Box, Flex } from "@chakra-ui/react";
import { Outlet } from "react-router-dom";
import { SettingsRail } from "./SettingsRail";

export function SettingsLayout() {
  return (
    <Flex gap={4} align="start" flexWrap={{ base: "wrap", md: "nowrap" }}>
      <SettingsRail />
      <Box flex="1" minW={0}>
        <Outlet />
      </Box>
    </Flex>
  );
}
