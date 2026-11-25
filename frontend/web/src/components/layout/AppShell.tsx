import { Badge, Box, Button, Flex, HStack, Text, VStack } from "@chakra-ui/react";
import { NavLink, Outlet } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { useAuth } from "@/auth/AuthContext";
import { AppNativeSelect } from "@/components/ui/native-select";

const links = [
  { to: "/", label: "Feed" },
  { to: "/bids", label: "Bids" },
  { to: "/skills", label: "Skills" },
  { to: "/templates", label: "Templates" },
  { to: "/filters", label: "Filters" },
  { to: "/pricing", label: "Pricing" },
  { to: "/autobid", label: "Autobid" },
  { to: "/activity", label: "Activity" },
  { to: "/account", label: "Account" },
];

export function AppShell() {
  const { user, logout } = useAuth();
  const { accounts, accountId, setAccountId, setup } = useAccount();

  return (
    <Flex minH="100vh" bg="bg.canvas" color="fg" direction={{ base: "column", md: "row" }}>
      <Box
        as="aside"
        w={{ base: "100%", md: "220px" }}
        flexShrink={0}
        bg="bg.panel"
        borderRightWidth={{ base: 0, md: "1px" }}
        borderBottomWidth={{ base: "1px", md: 0 }}
        borderColor="border"
        p={4}
      >
        <Text fontWeight="bold" fontSize="xl" letterSpacing="-0.02em" mb={5} color="fg">
          BidPilot
        </Text>
        <VStack align="stretch" gap={1} as="nav" aria-label="Primary">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === "/"} style={{ textDecoration: "none" }}>
              {({ isActive }) => (
                <Box
                  px={3}
                  py={2}
                  rounded="md"
                  fontSize="sm"
                  fontWeight={isActive ? "semibold" : "medium"}
                  bg={isActive ? "brand.subtle" : "transparent"}
                  color={isActive ? "brand.fg" : "fg.muted"}
                  _hover={{ bg: isActive ? "brand.subtle" : "bg.muted", color: isActive ? "brand.fg" : "fg" }}
                >
                  {l.label}
                </Box>
              )}
            </NavLink>
          ))}
        </VStack>
      </Box>
      <Flex direction="column" flex="1" minW="0">
        <HStack
          as="header"
          justify="space-between"
          px={{ base: 4, md: 6 }}
          py={3}
          bg="bg.panel"
          borderBottomWidth="1px"
          borderColor="border"
          gap={3}
          flexWrap="wrap"
        >
          <HStack gap={3} flexWrap="wrap">
            <Text fontSize="sm" fontWeight="medium" color="fg.muted">
              Account
            </Text>
            <AppNativeSelect
              aria-label="Account switcher"
              w="180px"
              value={accountId ?? ""}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.length === 0 ? <option value="">No accounts</option> : null}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </AppNativeSelect>
            {setup ? (
              <Badge size="sm" variant="subtle" colorPalette={setup.ready ? "green" : "orange"}>
                Setup {setup.ready ? "ready" : "incomplete"}
              </Badge>
            ) : null}
          </HStack>
          <HStack gap={3}>
            <Text fontSize="sm" color="fg.muted">
              {user?.email}
            </Text>
            <Button size="sm" variant="outline" colorPalette="gray" onClick={() => void logout()}>
              Log out
            </Button>
          </HStack>
        </HStack>
        <Box as="main" p={{ base: 4, md: 6 }} flex="1" bg="bg.canvas" color="fg">
          <Outlet />
        </Box>
      </Flex>
    </Flex>
  );
}
