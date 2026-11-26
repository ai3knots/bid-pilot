import { Badge, Text } from "@chakra-ui/react";
import type { ComponentProps } from "react";
import { splitWildcards } from "@/components/templates/wildcardParts";

/** Template text with each wildcard shown as a badge: a known one in the brand colour with its name, an unknown one in orange as written. */
export function WildcardText({ text, ...rest }: { text: string } & Omit<ComponentProps<typeof Text>, "children">) {
  return (
    <Text whiteSpace="pre-wrap" lineHeight="1.7" {...rest}>
      {splitWildcards(text).map((p, i) =>
        p.kind === "text" ? (
          <span key={i}>{p.text}</span>
        ) : (
          <Badge
            key={i}
            data-testid="wildcard-badge"
            title={p.label ? p.raw : `${p.raw} is not a wildcard BidPilot knows`}
            size="sm"
            variant="subtle"
            colorPalette={p.label ? "brand" : "orange"}
            mx={1}
            verticalAlign="baseline"
          >
            {p.label ?? p.raw}
          </Badge>
        ),
      )}
    </Text>
  );
}
