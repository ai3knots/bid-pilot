import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { fetchGeneralProfile, fetchSubProfiles, MAX_PROFILE_DESCRIPTION, type FlnProfile } from "../../infra/freelancer/profilesApi.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import { LlmError, type LlmGateway } from "../../infra/llm/gateway.js";
import { NotFoundError, RateLimitedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AccountsService } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { SkillsService } from "../skills/index.js";
import { buildMatchPrompt, parseMatchAnswer } from "./profiles.match.js";
import type { ProfilesRepository, SyncedProfile } from "./profiles.repository.js";
import { effectiveDescription, pickProfileLink, type AiMatchOutcome, type AiMatchStatus, type AiProjectMatcher, type MatchableProject, type ProfileLink, type ProfileLinker, type ProfileNames, type ProfileRecord, type ProfilesOverview, type ProfilesSyncSummary, type ProfileView } from "./profiles.types.js";

interface CallLimiter {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

export interface ProfilesOptions {
  /** Absent when AI is off: AI matching then has no effect. */
  llm?: LlmGateway | undefined;
  /** The same hourly ceiling on provider calls that proposals use. */
  maxLlmCallsPerHour: number;
  limiter: CallLimiter;
  now?: () => Date;
}

const SYNC_PER_MINUTE = 6;
/** A model answers with a number or NONE: a few tokens are plenty, and a short ceiling keeps a rambling answer cheap. */
const MATCH_MAX_OUTPUT_TOKENS = 40;

const toView = (p: ProfileRecord): ProfileView => ({
  id: p.id,
  kind: p.kind,
  freelancerProfileId: p.freelancerProfileId,
  name: p.name,
  skills: p.skills,
  defaultDescription: p.description,
  customDescription: p.customDescription,
  description: effectiveDescription(p),
  customised: p.customDescription !== null && p.customDescription.trim() !== "",
  syncedAt: p.syncedAt.toISOString(),
});

export class ProfilesService implements ProfileLinker, ProfileNames, AiProjectMatcher {
  private readonly now: () => Date;
  constructor(
    private readonly db: Db,
    private readonly repo: ProfilesRepository,
    private readonly accounts: AccountsService,
    private readonly skills: SkillsService,
    private readonly audit: AuditService,
    private readonly options: ProfilesOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async list(accountId: number): Promise<ProfilesOverview> {
    const rows = await this.repo.list(this.db, accountId);
    const enabled = await this.repo.aiMatchEnabled(this.db, accountId);
    const latest = rows.reduce<Date | null>((acc, r) => (acc === null || r.syncedAt > acc ? r.syncedAt : acc), null);
    return { aiMatch: this.statusOf(enabled, rows.length), syncedAt: latest?.toISOString() ?? null, profiles: rows.map(toView) };
  }

  /**
   * The Refresh Profiles action. The general profile is read first (a failure there fails the sync). Sub-profiles are read
   * second: if that call fails, the general profile is still stored, the sub-profiles already stored are left alone (an error
   * must not look like "you have none"), and the summary says what went wrong. Custom descriptions are never changed.
   */
  async sync(userId: number, accountId: number): Promise<ProfilesSyncSummary> {
    const throttle = await this.options.limiter.hit("profiles-sync", String(userId), SYNC_PER_MINUTE, 60);
    if (!throttle.allowed) throw new RateLimitedError("Too many profile refreshes. Try again shortly.", throttle.retryAfterSeconds);
    const account = await this.accounts.findById(accountId);
    if (!account) throw new NotFoundError("Account not found");
    const reader = await this.accounts.readerFor(accountId);

    let general: FlnProfile;
    try {
      general = await fetchGeneralProfile(reader, account.freelancerUserId);
    } catch (err) {
      throw this.upstream(err, "Could not read the profile from Freelancer");
    }

    let sub: { profiles: FlnProfile[]; malformed: number } | null = null;
    let subProfilesError: string | null = null;
    try {
      sub = await fetchSubProfiles(reader, account.freelancerUserId);
    } catch (err) {
      if (err instanceof LocalRateLimitError) throw this.upstream(err, "Freelancer rate budget");
      if (!(err instanceof FlnError)) throw err;
      // A refusal reads as its status; a body that could not be understood reads as what was wrong with it.
      subProfilesError = err.status !== null && err.status >= 400 ? `Freelancer answered HTTP ${err.status}` : err.message;
    }

    // A sub-profile lists its skills by id only: names come from the account's skills and from the general profile's own list.
    const known = new Map<number, string>(general.skills.flatMap((s) => (s.name ? [[s.id, s.name] as [number, string]] : [])));
    for (const s of await this.skills.list(accountId)) known.set(s.skillId, s.name);
    const named = (p: FlnProfile): SyncedProfile => ({
      kind: p.kind,
      freelancerProfileId: p.freelancerProfileId,
      name: p.name,
      description: p.description,
      skills: p.skills.map((s) => ({ id: s.id, name: s.name ?? known.get(s.id) ?? `Skill ${s.id}` })),
    });

    const now = this.now();
    const summary = await withTransaction(this.db, async (tx) => {
      const before = await this.repo.list(tx, accountId);
      const beforeSubs = new Set(before.filter((p) => p.kind === "sub").map((p) => p.freelancerProfileId));
      await this.repo.upsertMany(tx, accountId, [named(general)], now);
      await this.repo.deleteMissing(tx, accountId, "general", [general.freelancerProfileId]);
      let added = 0;
      let removed = 0;
      if (sub) {
        await this.repo.upsertMany(tx, accountId, sub.profiles.map(named), now);
        removed = await this.repo.deleteMissing(tx, accountId, "sub", sub.profiles.map((p) => p.freelancerProfileId));
        added = sub.profiles.filter((p) => !beforeSubs.has(p.freelancerProfileId)).length;
      }
      return { subProfiles: sub ? sub.profiles.length : beforeSubs.size, added, removed, unreadable: sub?.malformed ?? 0, subProfilesError } satisfies ProfilesSyncSummary;
    });
    await this.audit.record({ actorUserId: userId, accountId, action: "profiles.synced", details: { ...summary } });
    return summary;
  }

  /** Overrides (or, with null or blank text, restores) the description AI matching reads for one profile. */
  async setDescription(userId: number, accountId: number, id: number, text: string | null): Promise<ProfileView> {
    const cleaned = text === null ? "" : text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, " ").trim();
    if (cleaned.length > MAX_PROFILE_DESCRIPTION) throw new ValidationError([{ path: "description", message: `must be at most ${MAX_PROFILE_DESCRIPTION} characters` }]);
    const row = await this.repo.setCustomDescription(this.db, accountId, id, cleaned === "" ? null : cleaned);
    if (!row) throw new NotFoundError("Profile not found");
    await this.audit.record({ actorUserId: userId, accountId, action: "profiles.description_updated", details: { profileId: row.id, profile: row.name, reset: cleaned === "" } });
    return toView(row);
  }

  async aiMatchStatus(accountId: number): Promise<AiMatchStatus> {
    const [enabled, rows] = await Promise.all([this.repo.aiMatchEnabled(this.db, accountId), this.repo.list(this.db, accountId)]);
    return this.statusOf(enabled, rows.length);
  }

  async setAiMatch(userId: number, accountId: number, enabled: boolean): Promise<AiMatchStatus> {
    await this.repo.setAiMatch(this.db, accountId, enabled);
    await this.audit.record({ actorUserId: userId, accountId, action: "profiles.ai_match_updated", details: { enabled } });
    return this.aiMatchStatus(accountId);
  }

  // ---- used by bidding ------------------------------------------------------------------------------------------

  /** Sub-profile names by Freelancer profile id, for labelling bids read back from Freelancer. */
  async names(accountId: number): Promise<ReadonlyMap<number, string>> {
    return new Map((await this.repo.list(this.db, accountId)).filter((p) => p.kind === "sub").map((p) => [p.freelancerProfileId, p.name]));
  }

  /** The profile a bid on a project with these skills is linked to (see `pickProfileLink`), or null. */
  async linkFor(accountId: number, projectSkillIds: readonly number[], focusSkillId?: number): Promise<ProfileLink | null> {
    return pickProfileLink(projectSkillIds, await this.repo.list(this.db, accountId), focusSkillId);
  }

  /**
   * Asks the model whether the project fits one of the account's profiles. `inactive` means the check does not apply (it is
   * off, no model is configured, or no profiles are synced) and the bid carries on; `error` means it applied and could not be
   * answered, which the caller must treat as "do not bid". The model's answer is accepted only as a number from the list.
   */
  async evaluate(accountId: number, project: MatchableProject): Promise<AiMatchOutcome> {
    const [enabled, rows] = await Promise.all([this.repo.aiMatchEnabled(this.db, accountId), this.repo.list(this.db, accountId)]);
    if (!enabled) return { status: "inactive", reason: "AI project match is off" };
    const llm = this.options.llm;
    if (!llm) return { status: "inactive", reason: "no AI provider is configured" };
    if (!rows.length) return { status: "inactive", reason: "no profiles are synced" };

    const budget = await this.options.limiter.hit("llm", "global", this.options.maxLlmCallsPerHour, 3600);
    if (!budget.allowed) return { status: "error", reason: "LLM_BUDGET", detail: `the hourly limit of ${this.options.maxLlmCallsPerHour} AI calls was reached` };

    const prompt = buildMatchPrompt(
      { title: project.title, description: project.description, skills: project.skills.map((s) => s.name) },
      rows.map((p) => ({ name: p.name, kind: p.kind, description: effectiveDescription(p), skills: p.skills.map((s) => s.name) })),
    );
    let text: string;
    try {
      text = (await llm.generate({ system: prompt.system, user: prompt.user, maxOutputTokens: MATCH_MAX_OUTPUT_TOKENS })).text;
    } catch (err) {
      if (!(err instanceof LlmError)) throw err; // a bug, not a provider answer
      return { status: "error", reason: "LLM_ERROR", detail: err.fatal ? `the AI provider rejected the request (HTTP ${err.status ?? "?"}); check the key and the model` : err.message };
    }
    const answer = parseMatchAnswer(text, rows.length);
    if (answer.kind === "none") return { status: "no_match" };
    if (answer.kind === "invalid") return { status: "error", reason: "INVALID_ANSWER", detail: "the model's answer was not a profile number or NONE" };
    const chosen = rows[answer.index];
    if (!chosen) return { status: "error", reason: "INVALID_ANSWER", detail: "the model named a profile that does not exist" };
    return { status: "matched", profile: { freelancerProfileId: chosen.freelancerProfileId, name: chosen.name, kind: chosen.kind } };
  }

  private statusOf(enabled: boolean, profileCount: number): AiMatchStatus {
    const reason = !this.options.llm ? "No AI provider is configured on this server." : profileCount === 0 ? "No profiles are synced yet. Refresh Profiles first." : null;
    return { enabled, active: enabled && reason === null, inactiveReason: reason };
  }

  private upstream(err: unknown, message: string): Error {
    if (err instanceof LocalRateLimitError) return new RateLimitedError("BidPilot is close to Freelancer's rate limit. Try again shortly.", Math.ceil(err.retryAfterMs / 1000));
    if (err instanceof FlnError) return new UpstreamError(message, { status: err.status, retryable: err.retryable });
    return err instanceof Error ? err : new Error(message);
  }
}
