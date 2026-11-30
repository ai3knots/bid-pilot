import { Badge } from "@chakra-ui/react";
import { LuCircleCheck, LuCircleX, LuClock, LuFlaskConical, LuTriangleAlert, LuUndo2 } from "react-icons/lu";
import type { BidState } from "@/api/types";
import { STATE_META } from "./bidMeta";

const ICON = {
  placed: LuCircleCheck,
  simulated: LuFlaskConical,
  failed: LuCircleX,
  pending: LuClock,
  withdrawn: LuUndo2,
  vanished: LuTriangleAlert,
} as const;

/** What became of a bid, as a colour, an icon and a word, so it never rests on colour alone. */
export function BidStateBadge({ state, size = "sm" }: { state: BidState; size?: "sm" | "md" }) {
  const meta = STATE_META[state];
  const Icon = ICON[state];
  return (
    <Badge size={size} variant="subtle" colorPalette={meta.palette} data-testid="bid-state" data-state={state} gap={1.5}>
      <Icon size={size === "sm" ? 12 : 14} aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}
