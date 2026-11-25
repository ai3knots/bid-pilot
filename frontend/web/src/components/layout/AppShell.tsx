import { Box, Button, Flex, HStack, Text, VStack } from "@chakra-ui/react";
import { NavLink, Outlet } from "react-router-dom";
import { useAccount } from "@/account/AccountContext";
import { useAuth } from "@/auth/AuthContext";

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
    <Flex minH="100vh" bg="bg.canvas" color="fg">
      <Box
        as="aside"
        w={{ base: "100%", md: "220px" }}
        bg="bg.panel"
        borderRightWidth="1px"
        borderColor="border"
        p={4}
        className="shrink-0"
      >
        <Text fontWeight="700" fontSize="xl" letterSpacing="-0.02em" mb={5} color="fg">
          BidPilot
        </Text>
        <VStack align="stretch" gap={1} as="nav" aria-label="Primary">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === "/"}
              className={({ isActive }) => (isActive ? "bp-nav-link bp-nav-link--active" : "bp-nav-link")}
            >
              {l.label}
            </NavLink>
          ))}
        </VStack>
      </Box>
      <Flex direction="column" flex="1" minW={0}>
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
            <Text fontSize="sm" fontWeight="500" color="fg.muted">
              Account
            </Text>
            <select
              aria-label="Account switcher"
              className="rounded-md border px-2 py-1.5 text-sm font-medium"
              value={accountId ?? ""}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.length === 0 && <option value="">No accounts</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            {setup && (
              <Text fontSize="xs" fontWeight="600" color={setup.ready ? "green.700" : "orange.700"}>
                Setup {setup.ready ? "ready" : "incomplete"}
              </Text>
            )}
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
