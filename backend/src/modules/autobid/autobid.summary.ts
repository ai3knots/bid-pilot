// Pure: the summary shown on the autobidding page (PRD section 3.8, "Bid summary messages").

export interface AutobidState {
  enabled: boolean;
  timeLimitMinutes: number | null;
  timeLimitUntil: Date | null;
  bidsLimit: number | null;
  bidsPlaced: number;
}

export function describeDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "";
  const m = rest ? `${rest} minute${rest === 1 ? "" : "s"}` : "";
  return [h, m].filter(Boolean).join(" ");
}

export function autobidSummary(state: AutobidState, now: Date): { text: string; remainingMinutes: number | null; remainingBids: number | null } {
  const remainingMinutes = state.timeLimitUntil ? Math.max(0, Math.ceil((state.timeLimitUntil.getTime() - now.getTime()) / 60_000)) : null;
  const remainingBids = state.bidsLimit === null ? null : Math.max(0, state.bidsLimit - state.bidsPlaced);

  if (!state.enabled) return { text: "Autobidding is off", remainingMinutes, remainingBids };

  const time = state.timeLimitMinutes !== null ? describeDuration(state.timeLimitMinutes) : null;
  const bids = state.bidsLimit !== null ? `${state.bidsLimit} bid${state.bidsLimit === 1 ? "" : "s"}` : null;
  let text: string;
  if (time && bids) text = `Will stop after ${time} or ${bids}, whichever happens first`;
  else if (time) text = `Will stop after ${time}`;
  else if (bids) text = `Will stop after placing ${bids}`;
  else text = "Will run until you turn it off";
  return { text, remainingMinutes, remainingBids };
}
