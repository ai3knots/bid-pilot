// Reading an account's profiles from Freelancer: the general profile and the sub-profiles ("Web", "3D", ...).
//
// Verified live on 2026-11-26 with spikes/profiles-probe.mjs (see Docs/BidPilot – API Findings.md):
//   - The general profile comes from `GET /users/0.1/self/` with the `jobs` and `profile_description` projections.
//   - Sub-profiles come from `GET /users/0.1/profiles/?user_id=<id>`. At least one filter is required (a call with none, or with
//     `user_ids[]`, `users[]` or `owner_id`, answers 400 "At least one filter is required"). The answer is
//     `result.profiles`, a list of { id, user_id, profile_name, hourly_rate, tagline, description, seo_url, status, is_default,
//     skill_ids (ids only, no names), create_date, last_updated_date }.
// The parser keeps only what BidPilot uses, counts what it could not read, and never guesses an id.
import { sanitizeText } from "../../shared/domain/sanitize.js";
import { FlnError, type FreelancerReader, type QueryParams } from "./reader.js";

export const MAX_PROFILE_DESCRIPTION = 4000;

export interface FlnSkillRef {
  id: number;
  /** Absent when Freelancer sent only ids. */
  name?: string;
}

export interface FlnProfile {
  kind: "general" | "sub";
  /** For the general profile this is the Freelancer user id. */
  freelancerProfileId: number;
  name: string;
  description: string;
  skills: FlnSkillRef[];
}

/** The request for sub-profiles (verified: `user_id` is the filter that works). */
export const subProfilesQuery = (freelancerUserId: number): QueryParams => ({ user_id: freelancerUserId });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const firstString = (o: Record<string, unknown>, keys: readonly string[]): string | null => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string") return v;
  }
  return null;
};
const cleanDescription = (raw: string | null): string => (raw ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, " ").trim().slice(0, MAX_PROFILE_DESCRIPTION);

function skillsOf(raw: unknown): FlnSkillRef[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : [];
  const seen = new Set<number>();
  const out: FlnSkillRef[] = [];
  for (const item of list) {
    const id = typeof item === "number" ? item : isRecord(item) && typeof item["id"] === "number" ? item["id"] : null;
    if (id === null || !Number.isInteger(id) || seen.has(id)) continue;
    seen.add(id);
    const name = isRecord(item) && typeof item["name"] === "string" ? sanitizeText(item["name"], 120) : "";
    out.push(name ? { id, name } : { id });
  }
  return out;
}

/** The general profile: the account's blurb and skills. Throws when the call returns no result at all. */
export async function fetchGeneralProfile(reader: FreelancerReader, freelancerUserId: number): Promise<FlnProfile> {
  const res = await reader.get<{ result?: unknown }>("/api/users/0.1/self/", { jobs: true, profile_description: true });
  const result = res.body?.result;
  if (!isRecord(result)) throw new FlnError("the profile call returned no result", { status: res.status });
  const id = typeof result["id"] === "number" ? result["id"] : freelancerUserId;
  return {
    kind: "general",
    freelancerProfileId: id,
    name: "General",
    description: cleanDescription(firstString(result, ["profile_description"])),
    skills: skillsOf(result["jobs"]),
  };
}

export interface SubProfilesResult {
  profiles: FlnProfile[];
  /** Entries that had no usable id or name, and so were left out. */
  malformed: number;
  /** Default (main) profile entries, which are the general profile and so not listed as sub-profiles. */
  skippedDefault: number;
  /** Profiles whose status is not "active", which are not listed. */
  skippedInactive: number;
}

/**
 * The sub-profiles. Accepts a list, `{ profiles: [...] }` or an object keyed by id. An entry that names a different user is
 * ignored (the call may be able to return other people's profiles). A body with no list at all is an error, so a changed
 * response is noticed instead of being read as "no profiles".
 */
export async function fetchSubProfiles(reader: FreelancerReader, freelancerUserId: number): Promise<SubProfilesResult> {
  const res = await reader.get<{ result?: unknown }>("/api/users/0.1/profiles/", subProfilesQuery(freelancerUserId));
  return parseSubProfiles(res.body, freelancerUserId, res.status);
}

export function parseSubProfiles(body: unknown, freelancerUserId: number, status = 200): SubProfilesResult {
  const result = isRecord(body) ? body["result"] : undefined;
  const container = isRecord(result) && "profiles" in result ? result["profiles"] : result;
  // An object is a list keyed by id only when everything in it is itself an object: `{ error: "..." }` is not a list of profiles.
  const list = Array.isArray(container) ? container : isRecord(container) && Object.values(container).every(isRecord) ? Object.values(container) : null;
  if (list === null) throw new FlnError("the profiles call returned no list of profiles", { status });

  const profiles: FlnProfile[] = [];
  let malformed = 0;
  let skippedDefault = 0;
  let skippedInactive = 0;
  const seen = new Set<number>();
  for (const item of list) {
    if (!isRecord(item)) {
      malformed++;
      continue;
    }
    const owner = item["user_id"];
    if (typeof owner === "number" && owner !== freelancerUserId) continue;
    const id = typeof item["id"] === "number" ? item["id"] : typeof item["profile_id"] === "number" ? item["profile_id"] : null;
    // The default profile is the account's main one, which is the general profile (read from the profile call): not a sub-profile.
    if (item["is_default"] === true) {
      skippedDefault++;
      continue;
    }
    // Only "active" has been seen (all five profiles on the probed account). A profile in any other state is not listed or linked:
    // a bid linked to a profile that is not live is more likely to be refused than to help.
    if (typeof item["status"] === "string" && item["status"].toLowerCase() !== "active") {
      skippedInactive++;
      continue;
    }
    const name = sanitizeText(firstString(item, ["profile_name", "name", "title"]), 120);
    if (id === null || !Number.isInteger(id) || !name || seen.has(id)) {
      malformed++;
      continue;
    }
    seen.add(id);
    profiles.push({
      kind: "sub",
      freelancerProfileId: id,
      name,
      description: cleanDescription(firstString(item, ["description", "profile_description"])),
      skills: skillsOf(item["skill_ids"] ?? item["jobs"] ?? item["skills"]),
    });
  }
  return { profiles, malformed, skippedDefault, skippedInactive };
}
