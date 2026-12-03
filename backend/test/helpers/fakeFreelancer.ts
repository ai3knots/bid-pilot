import { FlnError, type FreelancerReader, type ReaderFactory } from "../../src/infra/freelancer/reader.js";

/** What `GET /users/0.1/self/` reports about the account's plan, returned only for the projections that carry it (verified live 2026-11-30). */
export interface FakeStanding {
  bidsRemaining?: number;
  bidLimit?: number;
  membership?: string;
  limited?: boolean;
  sanctions?: number;
}

export interface FakeProfile {
  id: number;
  jobs: { id: number; name: string }[];
  /** The profile blurb, returned only when the call asks for the `profile_description` projection. */
  blurb?: string;
  standing?: FakeStanding;
}

interface Call {
  token: string;
  path: string;
  params: Record<string, unknown> | undefined;
}

/**
 * A stand-in for Freelancer's read API, keyed by token. It answers with raw JSON in the shapes verified against the live
 * service, so the application's real parsing code runs. Unknown or revoked tokens get a 401, like the real service.
 * Every call is recorded, so tests can assert what was asked, how often, and with which token.
 */
export class FakeFreelancer {
  readonly profiles = new Map<string, FakeProfile>();
  readonly calls: Call[] = [];
  /** Tokens that start answering 401 (an expired or revoked token). */
  readonly revoked = new Set<string>();
  /** Tokens whose every call answers 403 "Your account is suspended". */
  readonly suspended = new Set<string>();
  /** Tokens that work, except that the bid list answers 403 (a token without the permission to manage bids). */
  readonly noBidScope = new Set<string>();

  /** Raw search results, newest first, as the API would return them. */
  searchResults: unknown[] = [];
  /** Make the search narrow by the `jobs` asked for, as the real one does. Off by default: most tests put a project and expect it back. */
  searchBySkill = false;
  /** Answer a search that asks for upgrades with this error instead. */
  upgradeSearchFailure: Error | null = null;
  /** Raw details by Freelancer project id. A project with no entry is simply not returned. */
  readonly details = new Map<number, unknown>();
  readonly bidInfo = new Map<number, unknown>();
  /** The account's own bids as the list call returns them, and the projects they are on (keyed by id). */
  myBids: unknown[] = [];
  myBidProjects: Record<string, unknown> = {};
  /** The skills Freelancer's list holds, for the jobs search. */
  catalogJobs: { id: number; name: string }[] = [];
  /** Answer the jobs search with this error instead (null for normal behaviour). */
  catalogFailure: Error | null = null;
  /** The raw body of `GET /users/0.1/profiles/` (shape verified live 2026-11-26: result.profiles with profile_name, description, skill_ids, is_default). */
  subProfilesBody: unknown = { status: "success", result: { profiles: [] } };
  subProfilesFailure: Error | null = null;
  /**
   * The raw body of `GET /projects/0.1/categories/?job_details=true`. Shape verified live 2026-11-27: result.categories is a list
   * of { id, name } and result.jobs maps each category id to the jobs ({ id, name, ... }) in it.
   */
  categoriesBody: unknown = { status: "success", result: { categories: [], jobs: {} } };
  categoriesFailure: Error | null = null;
  categoryCalls = 0;
  /** Number of upcoming details calls to fail with a 500 (a transient upstream error). */
  failDetailsTimes = 0;

  addToken(token: string, profile: FakeProfile): void {
    this.profiles.set(token, profile);
  }

  callsTo(path: RegExp): Call[] {
    return this.calls.filter((c) => path.test(c.path));
  }

  reset(): void {
    this.calls.length = 0;
  }

  readonly factory: ReaderFactory = (token) => {
    const reader: FreelancerReader = {
      get: (path, params) => {
        const p = params as Record<string, unknown> | undefined;
        this.calls.push({ token, path, params: p });
        const profile = this.profiles.get(token);
        if (!profile || this.revoked.has(token)) {
          return Promise.reject(new FlnError("HTTP 401 RestExceptionCodes.NOT_AUTHENTICATED", { status: 401, errorCode: "RestExceptionCodes.NOT_AUTHENTICATED", fatal: true }));
        }
        const ok = (body: unknown) => Promise.resolve({ status: 200, body: body as never, rateLimit: { limit: null, remaining: 199, windows: [] }, ms: 1 });
        if (this.suspended.has(token)) {
          return Promise.reject(new FlnError("HTTP 403 AuthorisationExceptionCodes.PERMISSION_DENIED Your account is suspended", { status: 403, errorCode: "AuthorisationExceptionCodes.PERMISSION_DENIED", fatal: true }));
        }

        if (path === "/api/users/0.1/self/") {
          // Mirrors the real API: skills only appear with the explicit `jobs` projection, and the response also
          // carries personal data that the application must not store.
          const jobs = p?.["jobs"] === true ? profile.jobs : null;
          const s = profile.standing;
          const standing = s
            ? {
                ...(p?.["balance_details"] === true ? { account_balances: { ...(s.bidsRemaining !== undefined ? { bids_remaining: s.bidsRemaining } : {}), jobs_remaining: 191, balances: [{ amount: 12.5, currency: { id: 1, code: "USD", sign: "$" } }] } } : {}),
                ...(p?.["membership_details"] === true ? { membership_package: { id: 9, name: s.membership ?? "free", ...(s.bidLimit !== undefined ? { bid_limit: s.bidLimit } : {}) } } : {}),
                ...(p?.["limited_account"] === true && s.limited !== undefined ? { limited_account: s.limited } : {}),
                ...(p?.["sanction_details"] === true ? { user_sanctions: Array.from({ length: s.sanctions ?? 0 }, (_, i) => ({ id: i + 1 })) } : {}),
              }
            : {};
          return ok({ status: "success", result: { id: profile.id, username: "personal-username-must-not-be-stored", email: "private@example.com", jobs, ...(p?.["profile_description"] === true ? { profile_description: profile.blurb ?? "" } : {}), ...standing } });
        }
        if (path === "/api/users/0.1/profiles/") {
          if (this.subProfilesFailure) return Promise.reject(this.subProfilesFailure);
          // Like the real call: some filter is required, and `user_id` is the one that works.
          if (p?.["user_id"] !== profile.id) return Promise.reject(new FlnError("HTTP 400 RestExceptionCodes.BAD_REQUEST", { status: 400, errorCode: "RestExceptionCodes.BAD_REQUEST" }));
          return ok(this.subProfilesBody);
        }
        if (path === "/api/projects/0.1/projects/active/") {
          // Like the real call: `limit` and `offset` page the results and `total_count` says how many matched.
          const upgrades = (p?.["project_upgrades"] as string[] | undefined) ?? [];
          if (upgrades.length && this.upgradeSearchFailure) return Promise.reject(this.upgradeSearchFailure);
          const wanted = (p?.["jobs"] as number[] | undefined) ?? [];
          const matching = (this.searchResults as { upgrades?: Record<string, boolean>; jobs?: { id: number }[] }[]).filter(
            (r) => (!upgrades.length || upgrades.some((u) => r.upgrades?.[u] === true)) && (!this.searchBySkill || !wanted.length || (r.jobs ?? []).some((j) => wanted.includes(j.id))),
          );
          const limit = typeof p?.["limit"] === "number" ? p["limit"] : matching.length;
          const offset = typeof p?.["offset"] === "number" ? p["offset"] : 0;
          return ok({ status: "success", result: { total_count: matching.length, projects: matching.slice(offset, offset + limit) } });
        }
        if (path === "/api/projects/0.1/projects/") {
          if (this.failDetailsTimes > 0) {
            this.failDetailsTimes--;
            return Promise.reject(new FlnError("HTTP 500", { status: 500, retryable: true }));
          }
          const ids = (p?.["projects"] as number[] | undefined) ?? [];
          return ok({ status: "success", result: { projects: ids.flatMap((id) => (this.details.has(id) ? [this.details.get(id)] : [])) } });
        }
        if (path === "/api/projects/0.1/bids/") {
          if (this.noBidScope.has(token)) return Promise.reject(new FlnError("HTTP 403 AuthorisationExceptionCodes.PERMISSION_DENIED", { status: 403, errorCode: "AuthorisationExceptionCodes.PERMISSION_DENIED", fatal: true }));
          return ok({ status: "success", result: { bids: this.myBids, projects: this.myBidProjects } });
        }
        if (path === "/api/projects/0.1/categories/") {
          this.categoryCalls += 1;
          if (this.categoriesFailure) return Promise.reject(this.categoriesFailure);
          return ok(this.categoriesBody);
        }
        if (path === "/api/projects/0.1/jobs/search/") {
          if (this.catalogFailure) return Promise.reject(this.catalogFailure);
          const names = ((p?.["job_names"] as string[] | undefined) ?? []).map((n) => n.toLowerCase());
          return ok({ status: "success", result: this.catalogJobs.filter((j) => names.some((n) => j.name.toLowerCase().includes(n))).map((j) => ({ ...j, seo_url: "x", category: { id: 1, name: "Cat" } })) });
        }
        const bid = /\/projects\/0\.1\/projects\/(\d+)\/bidinfo\/$/.exec(path);
        if (bid) {
          const info = this.bidInfo.get(Number(bid[1]));
          return info ? ok({ status: "success", result: info }) : Promise.reject(new FlnError("HTTP 404", { status: 404 }));
        }
        return Promise.reject(new FlnError("HTTP 404", { status: 404 }));
      },
    };
    return reader;
  };
}
