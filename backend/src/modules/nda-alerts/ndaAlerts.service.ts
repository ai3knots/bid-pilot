import type { Db } from "../../infra/db/client.js";
import { searchActiveProjects, type FlnProject } from "../../infra/freelancer/projectsApi.js";
import type { FreelancerReader } from "../../infra/freelancer/reader.js";
import type { Logger } from "../../infra/logging/logger.js";
import { MailError, type Mailer } from "../../infra/mail/mailer.js";
import { composeAlert, isNdaProject } from "./ndaAlerts.message.js";
import type { NdaAlertsRepository } from "./ndaAlerts.repository.js";
import type { DeliveryResult, NdaAlertSettings } from "./ndaAlerts.types.js";

/** Minutes to wait after the first, second, ... failed try. After the last one the alert is given up. */
export const RETRY_MINUTES = [1, 2, 5, 15, 60] as const;
const BATCH = 10;
/** A claimed alert is out of reach for this long, far longer than one send can take. */
const LEASE_MS = 5 * 60_000;
/** Sent and given-up alerts are kept this long: much longer than a project stays news, so nothing is announced twice. */
export const KEEP_DAYS = 30;
const SEARCH_LIMIT = 100;
const SEARCH_MAX_PAGES = 2;

export interface NdaAlertDeps {
  db: Db;
  repo: NdaAlertsRepository;
  mailer: Mailer;
  settings: NdaAlertSettings;
  logger: Logger;
  now?: () => Date;
}

/**
 * Emails the team about every new project that requires an NDA, whatever the accounts' skills, filters and templates say.
 *
 *  - The poller's ordinary search only asks for the accounts' skills, so every `searchEverySeconds` this asks Freelancer
 *    for NDA projects with no skill filter (`project_upgrades[]=NDA`). What it finds joins the poll, so it is stored,
 *    evaluated and listed like any other project.
 *  - Each NDA project is queued once and the mail is sent beside the poll, never inside it: a slow or broken mail server
 *    cannot delay a bid.
 *  - Nothing here signs anything or bids.
 */
export class NdaAlertService {
  private readonly now: () => Date;
  private lastSearchAt: number | null = null;
  private delivering: Promise<void> | null = null;

  constructor(private readonly d: NdaAlertDeps) {
    this.now = d.now ?? (() => new Date());
  }

  async extraProjects(reader: FreelancerReader, now: Date): Promise<FlnProject[]> {
    if (this.lastSearchAt !== null && now.getTime() - this.lastSearchAt < this.d.settings.searchEverySeconds * 1000) return [];
    this.lastSearchAt = now.getTime();
    const found = await searchActiveProjects(reader, {
      skillIds: [],
      upgrades: ["NDA"],
      limit: SEARCH_LIMIT,
      maxPages: SEARCH_MAX_PAGES,
      updatedSince: new Date(now.getTime() - this.d.settings.maxAgeMinutes * 60_000),
    });
    // Checked again here: should Freelancer ever ignore the filter, the poll must not fill up with every project there is.
    return found.projects.filter(isNdaProject);
  }

  /** Queues an alert for each new NDA project among those read. */
  async observe(projects: readonly FlnProject[], now: Date): Promise<number> {
    const oldest = now.getTime() - this.d.settings.maxAgeMinutes * 60_000;
    const news = projects.filter((p) => isNdaProject(p) && (p.status === null || p.status === "active") && p.postedAt.getTime() >= oldest);
    const queued = await this.d.repo.enqueue(
      this.d.db,
      news.map((p) => ({ freelancerProjectId: p.freelancerProjectId, ...composeAlert(p), now })),
    );
    if (queued) this.d.logger.info({ queued }, "new NDA projects: email queued");
    return queued;
  }

  /** Starts sending what is due, unless that is already going on. Returns at once. */
  flush(): void {
    if (this.delivering) return;
    this.delivering = this.deliver()
      .then(() => undefined)
      .catch((err: unknown) => this.d.logger.error({ err }, "sending NDA alerts failed"))
      .finally(() => {
        this.delivering = null;
      });
  }

  /** Resolves when no send is going on. */
  idle(): Promise<void> {
    return this.delivering ?? Promise.resolve();
  }

  async deliver(): Promise<DeliveryResult> {
    const result: DeliveryResult = { sent: 0, failed: 0 };
    const at = this.now();
    for (const alert of await this.d.repo.claim(this.d.db, at, new Date(at.getTime() + LEASE_MS), BATCH)) {
      try {
        await this.d.mailer.send({ to: this.d.settings.recipients, subject: alert.subject, text: alert.body });
        await this.d.repo.markSent(this.d.db, alert.id, this.now());
        result.sent++;
        this.d.logger.info({ freelancerProjectId: alert.freelancerProjectId }, "NDA alert emailed");
      } catch (err) {
        if (!(err instanceof MailError)) throw err;
        const wait = RETRY_MINUTES[alert.attempts - 1];
        await this.d.repo.markFailed(this.d.db, alert.id, err.code, wait === undefined ? null : new Date(this.now().getTime() + wait * 60_000));
        result.failed++;
        this.d.logger[wait === undefined ? "error" : "warn"]({ freelancerProjectId: alert.freelancerProjectId, code: err.code, attempt: alert.attempts }, wait === undefined ? "NDA alert given up" : "NDA alert could not be emailed; will try again");
      }
    }
    return result;
  }

  /** Signs in to the mail server and says in the log whether it works. Sends nothing. */
  async checkMail(): Promise<boolean> {
    try {
      await this.d.mailer.verify();
      this.d.logger.info({ recipients: this.d.settings.recipients.length }, "NDA email alerts are on and the mail server accepted the sign-in");
      return true;
    } catch (err) {
      this.d.logger.error({ code: err instanceof MailError ? err.code : "UNKNOWN" }, "NDA email alerts are on but the mail server refused the connection or sign-in; check the SMTP settings");
      return false;
    }
  }

  purge(now: Date): Promise<number> {
    return this.d.repo.deleteCreatedBefore(this.d.db, new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  }
}
