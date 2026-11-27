import type { freelancerProfiles } from "./profiles.schema.js";

export type ProfileRecord = typeof freelancerProfiles.$inferSelect;

export interface ProfileSkillRef {
  id: number;
  name: string;
}

/** The profile a bid is linked to. Kept on the bid by value, so history survives a profile being removed on Freelancer. */
export interface ProfileLink {
  freelancerProfileId: number;
  name: string;
}

/** The part of a profile the linking rule needs. */
export interface LinkableProfile {
  kind: "general" | "sub";
  freelancerProfileId: number;
  name: string;
  skillIds: readonly number[];
}

export interface ProfileView {
  id: number;
  kind: "general" | "sub";
  freelancerProfileId: number;
  name: string;
  skills: ProfileSkillRef[];
  /** What Freelancer says. */
  defaultDescription: string;
  /** What the person wrote in BidPilot, or null. */
  customDescription: string | null;
  /** The text AI matching reads: the custom one when there is one, otherwise Freelancer's. */
  description: string;
  customised: boolean;
  syncedAt: string;
}

export interface AiMatchStatus {
  enabled: boolean;
  /** True when turning it on has an effect: an AI provider is configured and profiles are synced. */
  active: boolean;
  /** Why it has no effect, in words, when `enabled` but not `active`; also set when it is off and could not work. */
  inactiveReason: string | null;
}

export interface ProfilesOverview {
  aiMatch: AiMatchStatus;
  /** When the profiles were last synced, or null if never. */
  syncedAt: string | null;
  profiles: ProfileView[];
}

export interface ProfilesSyncSummary {
  /** Sub-profiles now stored, how many were new, and how many Freelancer no longer lists. */
  subProfiles: number;
  added: number;
  removed: number;
  /** Entries in the sub-profile list that could not be read. */
  unreadable: number;
  /** Set when the sub-profile call failed: the general profile was still synced and the sub-profiles were left as they were. */
  subProfilesError: string | null;
}

/** What AI matching decided. `inactive` and `error` are not verdicts: see the orchestrator for what each means for a bid. */
export type AiMatchOutcome =
  | { status: "inactive"; reason: string }
  | { status: "matched"; profile: ProfileLink & { kind: "general" | "sub" } }
  | { status: "no_match" }
  | { status: "error"; reason: "LLM_BUDGET" | "LLM_ERROR" | "INVALID_ANSWER"; detail: string };

/** The part of a project AI matching reads. */
export interface MatchableProject {
  title: string;
  description: string;
  skills: readonly { id: number; name: string }[];
}

/** Implemented by the profiles module and bound into bids and the orchestrator by the container. */
export interface ProfileLinker {
  /** `focusSkillId` is the skill the proposal is written around; a profile that has it is preferred (see `pickProfileLink`). */
  linkFor(accountId: number, projectSkillIds: readonly number[], focusSkillId?: number): Promise<ProfileLink | null>;
}

/** The names of an account's synced sub-profiles by Freelancer profile id. Implemented by the profiles module. */
export interface ProfileNames {
  names(accountId: number): Promise<ReadonlyMap<number, string>>;
}

export interface AiProjectMatcher {
  evaluate(accountId: number, project: MatchableProject): Promise<AiMatchOutcome>;
}

export const effectiveDescription = (p: Pick<ProfileRecord, "description" | "customDescription">): string => (p.customDescription !== null && p.customDescription.trim() !== "" ? p.customDescription : p.description);

const byName = (a: LinkableProfile, b: LinkableProfile): number => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.freelancerProfileId - b.freelancerProfileId;
};

/**
 * Which sub-profile a bid is linked to. Only sub-profiles whose selected skills include any of the project's skills are
 * candidates. Among them, in this order:
 *   1. the one that has the focus skill (the skill the proposal is written around), when there is one;
 *   2. the one that covers more of the project's skills;
 *   3. the first by name, ignoring case, then the lowest profile id, so the same project always gets the same profile.
 * The general profile is never chosen this way: a project that no sub-profile covers is linked to nothing, and Freelancer
 * then uses the account's default.
 */
export function pickProfileLink(projectSkillIds: readonly number[], profiles: readonly LinkableProfile[], focusSkillId?: number): ProfileLink | null {
  const wanted = new Set(projectSkillIds);
  if (!wanted.size) return null;
  const covered = (p: LinkableProfile): number => new Set(p.skillIds.filter((id) => wanted.has(id))).size;
  const candidates = profiles
    .filter((p) => p.kind === "sub" && covered(p) > 0)
    .map((p) => ({ p, focus: focusSkillId !== undefined && p.skillIds.includes(focusSkillId) ? 1 : 0, covered: covered(p) }));
  const hit = candidates.sort((a, b) => b.focus - a.focus || b.covered - a.covered || byName(a.p, b.p))[0]?.p;
  return hit ? { freelancerProfileId: hit.freelancerProfileId, name: hit.name } : null;
}
