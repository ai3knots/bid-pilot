import type { EventBus } from "../../infra/redis/eventBus.js";
import type { Logger } from "../../infra/logging/logger.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import type { AccountsService } from "../accounts/index.js";
import type { BidEvents, BidResultEvent } from "../bids/index.js";
import type { DecisionListener, WouldBidEvent } from "../ingest/index.js";
import { listingOf, projectLink, type ListingType, type ProjectsService } from "../projects/index.js";

/** The events the front end receives (PRD FR-132). Kept small and explicit: it is a public contract. */
export type NotificationEvent =
  | {
      type: "project.matched";
      accountId: number;
      /** The front end plays the sound (FR-133) on this event. */
      project: {
        id: number;
        freelancerProjectId: number;
        title: string;
        description: string;
        type: string;
        currency: string;
        budget: { min: number | null; max: number | null };
        skills: { id: number; name: string }[];
        postedAt: string;
        clientCountry: string | null;
        clientCountryName: string | null;
        clientCity: string | null;
        /** The project's page on freelancer.com, when we have its path. */
        link: string | null;
        language: string | null;
        listing: Record<ListingType, boolean> & { preferredOnly: boolean };
      };
    }
  | {
      type: "project.updated";
      accountId: number;
      /** BidPilot project ids whose Freelancer facts (bids, status, client, …) changed. */
      projectIds: number[];
    }
  | ({ type: "bid.result"; accountId: number } & BidResultEvent)
  /** The person was signed out or disabled: the server closes their open streams on this. Carries no data. */
  | { type: "session.ended" };

const DESCRIPTION_LIMIT = 600;

/**
 * Turns what the system notices into events for the people it concerns. A project that matches an account is announced
 * to that account's owner whether the account bids by itself or waits for a click (PRD section 5: "in both modes the
 * user is notified"). Titles and descriptions come from strangers, so they are cleaned before they leave.
 */
export class NotificationService implements DecisionListener, BidEvents {
  constructor(
    private readonly bus: EventBus,
    private readonly accounts: AccountsService,
    private readonly projects: ProjectsService,
    private readonly logger: Logger,
  ) {}

  static channel(userId: number): string {
    return `user:${userId}`;
  }

  async onWouldBid(events: readonly WouldBidEvent[]): Promise<void> {
    for (const e of events) {
      try {
        const [account, [project], client] = await Promise.all([this.accounts.findById(e.accountId), this.projects.facts([e.projectId]), this.projects.clientOf(e.projectId)]);
        if (!account || !project) continue;
        await this.publish(account.userId, {
          type: "project.matched",
          accountId: account.id,
          project: {
            id: project.id,
            freelancerProjectId: project.freelancerProjectId,
            title: sanitizeText(project.title, 200),
            description: sanitizeText(project.description, DESCRIPTION_LIMIT),
            type: project.type,
            currency: project.currencyCode,
            budget: { min: project.budgetMin, max: project.budgetMax },
            skills: project.skills,
            postedAt: project.postedAt.toISOString(),
            clientCountry: client?.countryCode ?? null,
            clientCountryName: client?.countryName ?? null,
            clientCity: client?.city ?? null,
            link: projectLink(project.seoUrl),
            language: project.language,
            listing: listingOf(project, client),
          },
        });
      } catch (err) {
        // A notification must never undo the decision it announces.
        this.logger.warn({ err: { message: (err as Error).message }, accountId: e.accountId }, "could not publish a match notification");
      }
    }
  }

  /** Tells each watching account that Freelancer facts moved so Search can soft-reload without a toast storm. */
  async onProjectsUpdated(projectIds: readonly number[]): Promise<void> {
    if (!projectIds.length) return;
    const watchers = await this.projects.accountWatchers(projectIds);
    if (!watchers.length) return;
    const byAccount = new Map<number, number[]>();
    for (const w of watchers) {
      const list = byAccount.get(w.accountId) ?? [];
      list.push(w.projectId);
      byAccount.set(w.accountId, list);
    }
    for (const [accountId, ids] of byAccount) {
      try {
        const account = await this.accounts.findById(accountId);
        if (!account) continue;
        await this.publish(account.userId, { type: "project.updated", accountId, projectIds: [...new Set(ids)] });
      } catch (err) {
        this.logger.warn({ err: { message: (err as Error).message }, accountId }, "could not publish a project update");
      }
    }
  }

  async bidResult(accountId: number, event: BidResultEvent): Promise<void> {
    const account = await this.accounts.findById(accountId);
    if (!account) return;
    await this.publish(account.userId, { type: "bid.result", accountId, ...event, title: sanitizeText(event.title, 200) });
  }

  /**
   * Closes every open stream of a person, on whichever API process holds it (the event bus reaches them all). Used when an
   * administrator disables them or resets their password: a stream opened before that must not go on delivering.
   */
  endStreams(userId: number): Promise<void> {
    return this.publish(userId, { type: "session.ended" });
  }

  subscribe(userId: number, handler: (event: NotificationEvent) => void): Promise<() => Promise<void>> {
    return this.bus.subscribe(NotificationService.channel(userId), (e) => handler(e as NotificationEvent));
  }

  private publish(userId: number, event: NotificationEvent): Promise<void> {
    return this.bus.publish(NotificationService.channel(userId), event);
  }
}
