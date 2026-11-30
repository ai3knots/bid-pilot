import { Box, Flex, Text } from "@chakra-ui/react";
import { Fragment } from "react";
import { LuChevronRight } from "react-icons/lu";

const STEPS = [
  { label: "Skill price", hint: "set for the bid's skill" },
  { label: "Skill set price", hint: "set for its skill set" },
  { label: "Category price", hint: "set for its category" },
  { label: "Fixed price", hint: "for all projects" },
  { label: "Default formula", hint: "your lower and higher %" },
] as const;

/**
 * The order BidPilot works out a price in: the first step that applies to a project is the one used (a fixed price applies when the
 * project's whole budget lies inside one of its ranges). The steps really are a sequence, so they are numbered; the cards below
 * follow the same order and names.
 */
export function PrecedenceStrip() {
  return (
    <Box as="section" aria-labelledby="price-order" bg="bg.panel" borderWidth="1px" borderColor="border" rounded="lg" shadow="xs" px={{ base: 4, md: 5 }} py={4} data-testid="price-order">
      <Text id="price-order" fontSize="sm" fontWeight="semibold" color="fg" mb={3}>
        How a price is chosen: the first step that applies wins
      </Text>
      <Flex as="ol" listStyleType="none" m={0} p={0} direction={{ base: "column", md: "row" }} align="stretch" gap={{ base: 2, md: 1 }}>
        {STEPS.map((step, i) => (
          <Fragment key={step.label}>
            <Flex as="li" align="center" gap={3} flex="1" minW={0} px={3} py={2} rounded="md" bg="bg.subtle" borderWidth="1px" borderColor="border.muted">
              <Flex boxSize={6} flexShrink={0} align="center" justify="center" rounded="full" bg="brand.solid" color="brand.contrast" fontSize="xs" fontWeight="semibold" className="tabular-nums" aria-hidden>
                {i + 1}
              </Flex>
              <Box minW={0}>
                <Text fontSize="sm" fontWeight="medium" color="fg" lineHeight="short">
                  {step.label}
                </Text>
                <Text fontSize="xs" color="fg.muted" lineHeight="short">
                  {step.hint}
                </Text>
              </Box>
            </Flex>
            {i < STEPS.length - 1 ? (
              <Box display={{ base: "none", md: "flex" }} alignItems="center" color="fg.subtle" flexShrink={0} aria-hidden>
                <LuChevronRight size={16} />
              </Box>
            ) : null}
          </Fragment>
        ))}
      </Flex>
    </Box>
  );
}
