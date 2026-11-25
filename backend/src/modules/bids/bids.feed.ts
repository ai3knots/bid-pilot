import { evaluateStage1, evaluateStage2, type MatchProfile, type MatchingService } from "../matching/index.js";
import type { FeedEnricher, FeedItem } from "../projects/index.js";
import type { BidPlanner } from "./bids.planner.js";

/**
 * What the project feed shows beside each project that needs pricing and matching: the price BidPilot would suggest,
 * and whether the account's AI filters would give it an AI bid. Bound to the projects module by the container.
 * It makes no call to Freelancer.
 */
export class BidFeedEnricher implements FeedEnricher {
  constructor(
    private readonly planner: BidPlanner,
    private readonly matching: MatchingService,
    private readonly now: () => Date,
  ) {}

  async enrich(accountId: number, items: readonly FeedItem[]): Promise<{ suggested: Awaited<ReturnType<BidPlanner["estimateMany"]>>[number]; aiEligible: boolean | null }[]> {
    const [suggested, profile] = await Promise.all([this.planner.estimateMany(accountId, items.map((i) => i.project)), this.matching.profileFor(accountId, "ai")]);
    const now = this.now();
    return items.map((item, i) => ({ suggested: suggested[i] ?? null, aiEligible: aiEligible(item, profile, now) }));
  }
}

/** True when the AI filters accept the project; null when that cannot be said yet (no client details, or no usable skills). */
export function aiEligible(item: FeedItem, profile: MatchProfile | null, now: Date): boolean | null {
  if (!profile || !item.client) return null;
  // The age limit is about detection, not about AI, so it is not applied here (as in the orchestrator's re-check).
  const stage1 = evaluateStage1(item.project, profile, now, Number.MAX_SAFE_INTEGER);
  return stage1.pass && evaluateStage2(item.client, profile).pass;
}
