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
    <Flex minH="100vh" bg="gray.50">
      <Box as="aside" w="220px" bg="white" borderRightWidth="1px" p={4} className="shrink-0">
        <Text fontWeight="bold" fontSize="lg" mb={4}>
          BidPilot
        </Text>
        <VStack align="stretch" gap={1}>
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === "/"}
              className={({ isActive }) =>
                `rounded px-3 py-2 text-sm ${isActive ? "bg-teal-700 text-white" : "text-gray-700 hover:bg-gray-100"}`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </VStack>
      </Box>
      <Flex direction="column" flex="1" minW={0}>
        <HStack as="header" justify="space-between" px={6} py={3} bg="white" borderBottomWidth="1px">
          <HStack gap={3}>
            <Text fontSize="sm" color="fg.muted">
              Account
            </Text>
            <select
              className="rounded border border-gray-300 bg-white px-2 py-1 text-sm"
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
              <Text fontSize="xs" color={setup.ready ? "green.600" : "orange.600"}>
                Setup {setup.ready ? "ready" : "incomplete"}
              </Text>
            )}
          </HStack>
          <HStack gap={3}>
            <Text fontSize="sm">{user?.email}</Text>
            <Button size="sm" variant="outline" onClick={() => void logout()}>
              Log out
            </Button>
          </HStack>
        </HStack>
        <Box as="main" p={6} flex="1">
          <Outlet />
        </Box>
      </Flex>
    </Flex>
  );
}
