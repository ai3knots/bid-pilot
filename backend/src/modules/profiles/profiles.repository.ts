import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { freelancerProfiles, profileSettings } from "./profiles.schema.js";
import type { ProfileRecord } from "./profiles.types.js";

export interface SyncedProfile {
  kind: "general" | "sub";
  freelancerProfileId: number;
  name: string;
  description: string;
  skills: { id: number; name: string }[];
}

export class ProfilesRepository {
  /** The general profile first, then the sub-profiles by name. */
  async list(exec: Executor, accountId: number): Promise<ProfileRecord[]> {
    return exec
      .select()
      .from(freelancerProfiles)
      .where(eq(freelancerProfiles.accountId, accountId))
      .orderBy(sql`${freelancerProfiles.kind} = 'general' desc`, sql`lower(${freelancerProfiles.name}) asc`, asc(freelancerProfiles.freelancerProfileId));
  }

  async find(exec: Executor, accountId: number, id: number): Promise<ProfileRecord | null> {
    const [row] = await exec
      .select()
      .from(freelancerProfiles)
      .where(and(eq(freelancerProfiles.accountId, accountId), eq(freelancerProfiles.id, id)))
      .limit(1);
    return row ?? null;
  }

  /** Inserts new profiles and refreshes the Freelancer-side fields of known ones. The custom description is never written here. */
  async upsertMany(exec: Executor, accountId: number, rows: readonly SyncedProfile[], now: Date): Promise<void> {
    if (!rows.length) return;
    await exec
      .insert(freelancerProfiles)
      .values(rows.map((r) => ({ accountId, kind: r.kind, freelancerProfileId: r.freelancerProfileId, name: r.name, description: r.description, skills: r.skills, skillIds: r.skills.map((s) => s.id), syncedAt: now })))
      .onConflictDoUpdate({
        target: [freelancerProfiles.accountId, freelancerProfiles.kind, freelancerProfiles.freelancerProfileId],
        set: {
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          skills: sql`excluded.skills`,
          skillIds: sql`excluded.skill_ids`,
          syncedAt: sql`excluded.synced_at`,
          updatedAt: now,
        },
      });
  }

  /** Removes the profiles of one kind that are not in `keep` (they no longer exist on Freelancer). Returns how many. */
  async deleteMissing(exec: Executor, accountId: number, kind: "general" | "sub", keep: readonly number[]): Promise<number> {
    const where = keep.length
      ? and(eq(freelancerProfiles.accountId, accountId), eq(freelancerProfiles.kind, kind), notInArray(freelancerProfiles.freelancerProfileId, [...keep]))
      : and(eq(freelancerProfiles.accountId, accountId), eq(freelancerProfiles.kind, kind));
    const gone = await exec.delete(freelancerProfiles).where(where).returning({ id: freelancerProfiles.id });
    return gone.length;
  }

  async setCustomDescription(exec: Executor, accountId: number, id: number, text: string | null): Promise<ProfileRecord | null> {
    const [row] = await exec
      .update(freelancerProfiles)
      .set({ customDescription: text, updatedAt: new Date() })
      .where(and(eq(freelancerProfiles.accountId, accountId), eq(freelancerProfiles.id, id)))
      .returning();
    return row ?? null;
  }

  async aiMatchEnabled(exec: Executor, accountId: number): Promise<boolean> {
    const [row] = await exec.select({ on: profileSettings.aiMatchEnabled }).from(profileSettings).where(eq(profileSettings.accountId, accountId)).limit(1);
    return row?.on ?? false;
  }

  async setAiMatch(exec: Executor, accountId: number, enabled: boolean): Promise<void> {
    await exec
      .insert(profileSettings)
      .values({ accountId, aiMatchEnabled: enabled })
      .onConflictDoUpdate({ target: profileSettings.accountId, set: { aiMatchEnabled: enabled, updatedAt: new Date() } });
  }
}
