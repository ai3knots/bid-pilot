import type { OperationDoc } from "./openapi.js";

/**
 * The words for each operation, keyed "METHOD /path/{param}". Paths, methods and every input are read from the
 * routers themselves; a test fails if an operation has no entry here or an entry has no operation.
 * Response bodies are described in prose (`returns`) because the services return plain objects, not Zod schemas.
 * Every status and error named here was read from the service code; keep it that way when editing.
 */
const idempotency = {
  name: "Idempotency-Key",
  description:
    "Optional. Send the same key again (a double click, a retry after a timeout) and you get the first result back instead of a second bid. 8 to 128 characters: letters, digits and _ . : -",
  pattern: "^[A-Za-z0-9_.:-]{8,128}$",
};

const deleted = "`{ deleted: true }`.";
const retryAfter = "Too many attempts. `Retry-After` says when to try again.";
const nameTaken = (what: string): string => `${what} with this name already exists.`;

export const catalog: Record<string, OperationDoc> = {
  // Auth
  "POST /auth/login": {
    summary: "Log in",
    description: [
      "Sets the `bp_sid` session cookie (httpOnly, SameSite=Strict). Failed attempts are throttled per address and per email.",
      "",
      "`rememberMe: true` keeps the session (and the cookie) for the longer remember-me lifetime (30 days by default, `SESSION_REMEMBER_TTL_SECONDS`) instead of the usual idle lifetime. Either way the lifetime slides: each use pushes it out.",
      "",
      "**If the person has two-factor sign-in on**, a correct password does not sign them in. The answer is `{ twoFactorRequired: true, challengeId }` and no cookie. Finish with `POST /auth/2fa/verify` within five minutes.",
    ].join("\n"),
    returns: "The logged-in user, or a challenge when a code is needed.",
    public: true,
    errors: { 401: "Wrong email or password.", 429: retryAfter },
  },
  "POST /auth/2fa/verify": {
    summary: "Finish a sign-in with a code",
    description:
      "The second step of a sign-in with two-factor on. Send the `challengeId` from the login answer and either `code` (the six digits the authenticator app shows) or `recoveryCode` (one of the codes shown when two-factor was turned on). On success the session cookie is set, with the lifetime chosen at the password step. A challenge works once, expires after five minutes and is destroyed after five wrong codes; a code works once even if it is still showing in the app; each recovery code works once. Every refusal reads the same.",
    returns: "The logged-in user.",
    public: true,
    errors: { 401: "The code is not valid, or the sign-in expired. Start again with the password.", 429: retryAfter },
  },
  "POST /auth/2fa/setup": {
    summary: "Start turning on two-factor sign-in",
    description: "Makes a secret for an authenticator app and returns it with `otpauthUri`, the address to show as a QR code. It is shown only now. Sign-in does not ask for a code until the next step has seen one work. Calling it again before then replaces the pending secret.",
    returns: "The secret and the otpauth address.",
    errors: { 409: "Two-factor sign-in is already on." },
  },
  "POST /auth/2fa/enable": {
    summary: "Finish turning on two-factor sign-in",
    description: "Send the six digits the app shows now. That proves the app has the secret. Then two-factor is on, other sessions are signed out, and eight recovery codes are returned. **They are shown once and kept only as hashes**: store them somewhere safe.",
    returns: "The recovery codes.",
    errors: { 401: "The code is not valid.", 409: "Already on.", 412: "Setup was not started (`error.details.code` is `SETUP_NOT_STARTED`).", 429: retryAfter },
  },
  "POST /auth/2fa/disable": {
    summary: "Turn off two-factor sign-in",
    description: "Needs the password and either a code or a recovery code, so a stolen session alone cannot remove it. Other sessions are signed out. (An operator who has lost access can run `npm run cli -- reset-2fa`.)",
    returns: "`{ disabled: true }`.",
    errors: { 401: "The password or the code is wrong.", 412: "It is not on (`NOT_ENABLED`).", 429: retryAfter },
  },
  "POST /auth/logout": { summary: "Log out", description: "Ends the session and clears the cookie.", returns: "A confirmation.", public: true },
  "GET /auth/me": { summary: "Who am I", returns: "The logged-in user, with `role`, `twoFactorEnabled` and `mustChangePassword`." },
  "POST /auth/change-password": {
    summary: "Change my password",
    description: "Also the way out of a password an administrator chose for you: while `mustChangePassword` is true, every other call answers 412 with `error.details.code` `PASSWORD_CHANGE_REQUIRED` until the password is changed here.",
    returns: "A confirmation.",
    errors: { 401: "The current password is wrong, or there is no session.", 429: retryAfter },
  },

  // Accounts
  "GET /accounts": { summary: "List my Freelancer accounts", returns: "Your accounts, each with its status, whether autobid is on, and token state. Tokens are never returned." },
  "POST /accounts": {
    summary: "Connect a Freelancer account",
    description:
      "**Administrators only.** Checks the token against Freelancer (that it works, and that it may manage bids), then stores it encrypted. The token is never returned or logged. `tokenGeneratedAt` (a date, or a date and time) says when the token was generated on Freelancer: a personal token lasts 30 days from then, so with it the expiry shown is exact; without it the token is assumed to be new. (To connect an account for another person use `POST /admin/users/{userId}/accounts`; the owner of an account replaces its token with `PUT /accounts/{accountId}/token`.)",
    status: 201,
    returns: "The new account.",
    errors: {
      400: "The token is rejected by Freelancer, cannot manage bids (it needs permission to manage your projects and bids, `fln:project_manage`), or `tokenGeneratedAt` is in the future or more than 30 days ago.",
      403: "Only an administrator can connect an account.",
      409: "This Freelancer account is already connected.",
      502: "Freelancer could not be reached to check the token. (A token Freelancer rejects is a 400 on `token`.)",
    },
  },
  "GET /accounts/{accountId}": { summary: "Get one account", returns: "The account, with its status, execution mode, allowance and token state." },
  "PATCH /accounts/{accountId}": {
    summary: "Update an account's settings",
    description:
      "Only the fields you send change. `status` can be set to `active` or `paused` only; `token_expired` and `restricted` are set by the system. `executionMode` `auto` allows autobid, but autobid also needs its own setting enabled.",
    returns: "The updated account.",
    errors: { 412: "Resuming is refused while the token is expired or after a Freelancer restriction (`error.details.code` is `TOKEN_EXPIRED` or `RESTRICTED`)." },
  },
  "PUT /accounts/{accountId}/token": {
    summary: "Replace the account's Freelancer token",
    description:
      "Use after the token expired (personal tokens last 30 days from the day they are generated). The new token is checked (that it works and may manage bids), stored encrypted, and replaces the old one. `tokenGeneratedAt` says when it was generated, so the expiry is exact (see `POST /accounts`). A token that belongs to a different Freelancer account, that Freelancer rejects, or that cannot manage bids, is a 400 on `token`.",
    returns: "The account with its new token state.",
    errors: { 502: "Freelancer could not be reached to check the token." },
  },

  // Skills
  "GET /accounts/{accountId}/skills": { summary: "List the account's skills", returns: "The skills with their state (included or excluded), priority and enabled flag." },
  "POST /accounts/{accountId}/skills": { summary: "Add a skill", status: 201, returns: "The new skill.", errors: { 409: "The skill is already in the list." } },
  "POST /accounts/{accountId}/skills/sync": {
    summary: "Sync skills from Freelancer",
    description: "Reads the skills from the account's Freelancer profile and updates the list.",
    returns: "The account's skills after the sync.",
    errors: {
      412: "The account has no usable token (`error.details.code` is `NO_TOKEN` or `TOKEN_EXPIRED`).",
      502: "Freelancer could not be reached or returned no skills.",
    },
  },
  "PUT /accounts/{accountId}/skills/priority": { summary: "Set the skill priority order", description: "Skills earlier in the list win when a project matches several. Every id must be an included skill of this account, with no duplicates.", returns: "The skills in their new order." },
  "DELETE /accounts/{accountId}/skills/priority": { summary: "Reset the skill priority to the default", returns: "The skills in the default order." },
  "GET /accounts/{accountId}/skills/catalog": {
    summary: "Search Freelancer's skills by name",
    description:
      "For the add-an-excluded-skill type-ahead: skills whose name contains `q` (2 to 60 characters), names that start with it first, at most 20. `inAccount` says whether the account already has the skill (`included` or `excluded`). Answers are cached for an hour, each person may search 30 times a minute, and the call has its own small budget on Freelancer, apart from the one the poller uses. Not yet measured against the live API: the response shape is read leniently.",
    returns: "The matching skills.",
    errors: { 429: "Too many searches, or BidPilot is close to its own limit for this call. `Retry-After` says when to retry.", 502: "Freelancer could not be reached." },
  },
  "PATCH /accounts/{accountId}/skills": {
    summary: "Change many skills at once",
    description: "The select-all and deselect-all buttons. `skillIds` is a list of ids or the word `all` (every skill of the account); `enabled` switches them on or off, `state` includes or excludes them (send at least one). Excluding a skill drops its priority. If any id is not the account's, nothing changes and the error names it.",
    returns: "The account's skills after the change.",
  },
  "PATCH /accounts/{accountId}/skills/{skillId}": { summary: "Include, exclude, enable or disable a skill", returns: "The updated skill." },
  "DELETE /accounts/{accountId}/skills/{skillId}": {
    summary: "Remove a skill",
    description: "Skills that came from the Freelancer profile cannot be removed; switch them off or exclude them instead.",
    returns: deleted,
    errors: { 409: "It is a profile skill." },
  },

  // Skill sets
  "GET /accounts/{accountId}/skill-sets": { summary: "List skill sets", returns: "A page of skill sets (named groups of skills)." },
  "POST /accounts/{accountId}/skill-sets": { summary: "Create a skill set", status: 201, returns: "The new skill set.", errors: { 409: nameTaken("A skill set") } },
  "GET /accounts/{accountId}/skill-sets/{id}": { summary: "Get a skill set", returns: "The skill set with its skills." },
  "PUT /accounts/{accountId}/skill-sets/{id}": { summary: "Replace a skill set", returns: "The updated skill set.", errors: { 409: nameTaken("A skill set") } },
  "DELETE /accounts/{accountId}/skill-sets/{id}": { summary: "Delete a skill set", returns: deleted },

  // Template categories
  "GET /accounts/{accountId}/template-categories": { summary: "List template categories", description: "Categories are ordered by priority.", returns: "The categories in order." },
  "POST /accounts/{accountId}/template-categories": { summary: "Create a template category", status: 201, returns: "The new category.", errors: { 409: nameTaken("A category") } },
  "POST /accounts/{accountId}/template-categories/defaults": {
    summary: "Ensure the default categories exist (idempotent)",
    description: "Adds the standard set (Greeting, Introduction, Skill Showcase, Portfolio, Closing Line) when the account has none; returns the existing list otherwise.",
    status: 201,
    returns: "The default categories (existing or newly created).",
  },
  "PATCH /accounts/{accountId}/template-categories/{id}": { summary: "Rename a category or change whether it is in every bid", returns: "The updated category.", errors: { 409: nameTaken("A category") } },
  "POST /accounts/{accountId}/template-categories/{id}/move": { summary: "Move a category up or down", description: "Moves it one place. At either end nothing changes.", returns: "The categories in their current order." },
  "DELETE /accounts/{accountId}/template-categories/{id}": { summary: "Delete a category", returns: deleted },

  // Templates
  "GET /accounts/{accountId}/templates": { summary: "List templates", description: "Sortable, and filterable by category or skill. Numbered pages.", returns: "A page of templates." },
  "POST /accounts/{accountId}/templates": { summary: "Create a template", description: "Wildcards in the text must be ones BidPilot supports; an unknown one is a 400 on `content`.", status: 201, returns: "The new template." },
  "POST /accounts/{accountId}/templates/preview": {
    summary: "Preview a bid for one skill from the templates",
    description:
      "What a bid built from the account's templates would read like for `skillId`, with no project. The project is a made-up sample (`sample` says so), the client's name has no source so the owner wildcards read \"there\", and nothing is stored. Call it again for a different mix, like Generate Random Bid. For an AI draft use `preview-bid` on a real project.",
    returns: "The text, the skill, the templates used and any placeholder that stayed unfilled.",
    errors: { 412: "No template is written for this skill (`error.details.code` is `NO_MATCHING_TEMPLATE`)." },
  },
  "GET /accounts/{accountId}/templates/{id}": { summary: "Get a template", returns: "The template with its skills." },
  "PUT /accounts/{accountId}/templates/{id}": { summary: "Replace a template", returns: "The updated template." },
  "DELETE /accounts/{accountId}/templates/{id}": { summary: "Delete a template", description: "Past bids keep the text they were sent with.", returns: deleted },

  // AI templates
  "GET /accounts/{accountId}/ai-templates": { summary: "List AI templates", returns: "A page of AI templates." },
  "POST /accounts/{accountId}/ai-templates": { summary: "Create an AI template", status: 201, returns: "The new AI template." },
  "POST /accounts/{accountId}/ai-templates/wizard": {
    summary: "Draft an AI template from setup answers",
    description: "Turns the answers into a draft and returns it. Nothing is stored; send the draft to `POST /ai-templates` to keep it.",
    returns: "The draft AI template.",
  },
  "GET /accounts/{accountId}/ai-templates/{id}": { summary: "Get an AI template", returns: "The AI template." },
  "PUT /accounts/{accountId}/ai-templates/{id}": { summary: "Replace an AI template", returns: "The updated AI template." },
  "DELETE /accounts/{accountId}/ai-templates/{id}": { summary: "Delete an AI template", returns: deleted },

  // Autobid
  "GET /accounts/{accountId}/autobid": { summary: "Get the autobid settings", returns: "Whether autobid is on, the delay and interval, the time and bid limits, and how many bids autobid has placed." },
  "PUT /accounts/{accountId}/autobid": {
    summary: "Change the autobid settings",
    description:
      "Only the fields you send change. Autobid places bids only when this is enabled **and** the account's `executionMode` is `auto`. Manual bids do not count toward `bidsLimit`.",
    returns: "The updated settings.",
  },

  // Autobid schedules
  "GET /accounts/{accountId}/autobid/schedules": {
    summary: "List autobid schedules",
    description: "Weekly times at which autobidding starts by itself, by start time. `description` writes each in words; `lastFiredOn` is the local date it last started.",
    returns: "The schedules.",
  },
  "POST /accounts/{accountId}/autobid/schedules": {
    summary: "Add an autobid schedule",
    description: [
      "`days` are 0 (Sunday) to 6 (Saturday), `startTime` is 24-hour wall-clock time (`07:00`) in `timezone` (an IANA name), so it follows daylight saving. `stopAfterHours` and `stopAfterBids` are the limits autobidding starts with (null for none); whichever is reached first stops it.",
      "",
      "Once a minute the ops worker starts every schedule that is due, at most once a day. A schedule noticed up to 30 minutes after its start time still starts (so a short outage does not lose the day); later than that, that day is skipped. It never takes over autobidding that is already running (it records that it left it alone), and an account that cannot bid at that moment (paused, token expired) is tried again until the window ends. The kill switch still applies to every bid.",
    ].join("\n"),
    status: 201,
    returns: "The new schedule.",
    errors: { 412: "The account already has 50 schedules (`error.details.code` is `TOO_MANY_SCHEDULES`)." },
  },
  "PUT /accounts/{accountId}/autobid/schedules/{id}": {
    summary: "Replace an autobid schedule",
    description: "Every field is sent. A changed schedule may start again today if its new time has not been reached.",
    returns: "The saved schedule.",
  },
  "DELETE /accounts/{accountId}/autobid/schedules/{id}": { summary: "Delete an autobid schedule", returns: deleted },

  // Filters
  "GET /accounts/{accountId}/filters/{kind}": {
    summary: "Get a filter set",
    description: [
      "`bid` decides which projects autobid may bid on. `ai` decides which of those get an AI proposal instead of a template one.",
      "",
      "Besides the client and budget rules a set can skip projects by language (lower-case codes such as `es`), by currency (upper-case codes such as `INR`) and by keywords in the title, the description or both (case-insensitive, matched as plain text, so `shop` also matches `workshop`).",
      "",
      "`inheritFields` (`ai` only) lists the groups taken from the `bid` set instead of the AI set's own values (\"Use account settings\"): payment, email, deposit, rating (the minimum, its window and whether unrated clients pass), minFixed, minHourly and countries. `effective` is what is actually applied: the same as the stored values for a `bid` set, and for an `ai` set the stored values with the inherited groups taken from the `bid` set.",
    ].join("\n"),
    returns: "The filter set and its effective values.",
  },
  "PUT /accounts/{accountId}/filters/{kind}": { summary: "Replace a filter set", description: "Every field is sent and replaces what was stored; the language, currency, keyword and inheritance lists may be left out and then become empty. A page that edits only some fields should use PATCH, so it cannot overwrite changes made elsewhere.", returns: "The saved filter set and its effective values.", errors: { 400: "Besides invalid fields: a country in both country lists, or `inheritFields` on the `bid` set (only the `ai` set can inherit)." } },
  "PATCH /accounts/{accountId}/filters/{kind}": {
    summary: "Change some filter fields",
    description: "Only the fields sent change (send at least one; `null` clears `minRating`). The stored row is locked while it is merged, so two pages saving different fields at the same moment both keep their change. A country listed as both included and excluded in the merged result is refused and nothing changes.",
    returns: "The saved filter set and its effective values.",
    errors: { 400: "Besides invalid fields: a country in both country lists after the merge, or `inheritFields` on the `bid` set." },
  },

  // Pricing
  "GET /accounts/{accountId}/pricing": { summary: "Get the pricing settings", returns: "The price and period settings." },
  "PUT /accounts/{accountId}/pricing": { summary: "Change the pricing settings", returns: "The updated settings." },
  "GET /accounts/{accountId}/pricing/price-rules": { summary: "List price rules", returns: "The price rules." },
  "PUT /accounts/{accountId}/pricing/price-rules": { summary: "Replace the price rules", description: "The whole list is replaced. Two rules with the same range for the same project type are rejected.", returns: "The saved price rules." },
  "GET /accounts/{accountId}/pricing/currency-price-rules": {
    summary: "List prices written in a project's own currency",
    description: "Fixed prices for a budget range in one currency (for example 400 EUR for a project of 250 to 750 EUR). The amounts are in that currency, not USD.",
    returns: "The currency price rules.",
  },
  "PUT /accounts/{accountId}/pricing/currency-price-rules": {
    summary: "Replace the prices written in a project's own currency",
    description:
      "The whole list is replaced. A rule applies to a project priced in the same currency, of the same type, whose whole budget range lies inside the rule's range (the narrowest rule wins). The price is used as written, then held inside the range Freelancer allows. It beats a USD rule and the formula. The same range twice for one currency is refused.",
    returns: "The saved rules.",
  },
  "GET /accounts/{accountId}/pricing/scoped-rules": {
    summary: "List the fixed prices set for skills, skill sets and categories",
    description:
      "Fixed bid prices for a budget range, set for one skill, one skill set or one Freelancer category, for bids built around that skill, around any skill that is in that skill set, or around any skill of that category. Each row has a project type, a currency, a budget range (`budgetMin` to `budgetMax`, in that currency) and a `price`. `label` is the skill or category name saved with the row, or the skill set's current name; the rows of a skill set that was deleted are not listed.",
    returns: "The rows, by skill, skill set or category, then project type, currency and range.",
  },
  "PUT /accounts/{accountId}/pricing/scoped-rules": {
    summary: "Replace the fixed prices set for skills, skill sets and categories",
    description:
      "The whole list is replaced. The price of a bid is the first that applies of: (1) a price for the skill the bid is built around, (2) a price for a skill set that holds that skill (one price list for every skill in the set, read from the set's members at the moment of the bid, so a skill added to the set is priced by it from the next bid), (3) a price for that skill's category, (4) an account-wide fixed price for the budget range (`/price-rules`, `/currency-price-rules`), (5) the formula. A skill that is in several sets with prices is priced by all of their rows together, the narrowest range winning, and rows that tie exactly go to the set created first. A row applies when the project is of its type and its whole budget lies inside the row's range; the narrowest range wins. A row in the project's own currency is used as written; a USD row also matches a project in another currency, by converting its budget with the project's exchange rate. A skill row carries `skillId` and its name as `label`; a skill set row carries `skillSetId`, which must be one of the account's own skill sets (its name is taken from the set); a category row carries `categoryId`, which must be in the loaded category list (its name is taken from there). A row names exactly one of them. The same range twice for one skill, skill set or category, project type and currency, a maximum below the minimum, or a price of 0 is refused.",
    returns: "The saved rows.",
  },
  "GET /accounts/{accountId}/pricing/categories": {
    summary: "The Freelancer categories BidPilot knows",
    description: "Each category with how many skills it holds, from the list loaded from Freelancer. `syncedAt` is null and the list is empty until the categories were loaded with the refresh call; category pricing rules do not apply until then.",
    returns: "The categories and when they were loaded.",
  },
  "POST /accounts/{accountId}/pricing/categories/refresh": {
    summary: "Load the Freelancer categories",
    description: "Reads Freelancer's category list with the account's token (one call, from the small catalogue budget that is separate from the poller's) and replaces the stored list of which skill belongs to which category. Nothing is changed when Freelancer's answer holds no skills. 429 when BidPilot is close to its Freelancer rate limit, 502 when Freelancer could not be reached.",
    returns: "The categories, when they were loaded, and how many entries could not be read.",
  },
  "GET /accounts/{accountId}/pricing/budget-tiers": {
    summary: "The predefined budget ranges",
    description:
      "The fixed and hourly budget tiers (Micro project to Huge project; Basic to Skilled) with each tier's range in nine currencies, to fill in the price pages. The data is copied from the reference product's table; Freelancer's own documentation does not publish it and it has not been checked against the API. A rule applies by the project's actual budget, not by tier name.",
    returns: "The tiers, each with its range per currency.",
  },
  "GET /accounts/{accountId}/pricing/period-rules": { summary: "List period rules", returns: "The period rules." },
  "PUT /accounts/{accountId}/pricing/period-rules": { summary: "Replace the period rules", description: "The whole list is replaced.", returns: "The saved period rules." },

  // Projects and bids
  "GET /accounts/{accountId}/projects": {
    summary: "The project feed",
    description: [
      "Projects Freelancer posted that BidPilot has seen, newest first, with what the account's rules decided about each. Cursor paging: pass `meta.nextCursor` back as `cursor`.",
      "",
      "Each entry also carries the project's `link` on freelancer.com, its `language`, the `listing` flags (featured, sealed, nda, urgent, recruiter, ip, preferredOnly), the client's country, country name, city, ratings and review counts, `myBid` (the bid this account already has on it, if any), `suggested` (the price and period the account's rules would give, worked out without calling Freelancer, so it is an estimate: the real allowed range is applied when a bid is placed) and `aiEligible` (would the account's AI filters give it an AI bid; null until the client's details are in).",
      "",
      "Filters: `decision`, `projectType`, `listing` (comma list; a project that carries ANY of them is kept), `q` (case-insensitive match in title or description) and `aiMismatch=true` (only projects the AI filters would not give an AI bid). `aiMismatch` is applied to the loaded page, so a page can be shorter than `limit` while `meta.nextCursor` is still set. Projects stored before the link, city and language were captured show null for them.",
    ].join("\n"),
    returns: "A page of projects with their decision and reasons.",
  },
  "GET /accounts/{accountId}/projects/lookup": {
    summary: "Project Report — why did BidPilot not pick this project?",
    description:
      "Paste a project's freelancer.com address (`link`, for example https://www.freelancer.com/projects/category/Project-Title). If BidPilot has stored the project, the answer includes the feed entry plus a Bidman-style `report` checklist (budget, language, currency, AI match, skills, client filters, templates) re-evaluated against the account's current settings. Nothing is fetched from Freelancer, so it costs none of the call budget. BidPilot keeps only a few days of projects: an older one, one posted before BidPilot was watching, or one with none of the searched skills answers `found: false` with a `hint`.",
    returns: "`found`, optional `hint`, `project` entry, and `report` checklist sections when found.",
    errors: { 400: "The link is not a freelancer.com project address." },
  },
  "POST /accounts/{accountId}/projects/{projectId}/preview-bid": {
    summary: "Preview a bid (sends nothing)",
    description:
      "Builds the proposal, price and period the account would bid with, so you can read them first (Generate Random Bid). Repeat it for another version. Nothing is sent or stored. `skillId` builds it for one skill; `mode` is `auto` (the account's rules choose AI or templates), `ai` or `basic`.",
    returns: "The draft: text, amount, period, and whether it is AI (with the reason if it fell back to templates), and `profile`: the Freelancer sub-profile a bid on this project would be linked to (or null).",
    errors: { 412: "A proposal or price could not be built. `error.details.code` says why.", 502: "Freelancer could not be reached." },
  },
  "POST /accounts/{accountId}/projects/{projectId}/bids": {
    summary: "Place a bid",
    description: [
      "Three ways to call it:",
      "- `{}`: Place Bid. Everything is generated from the account's templates and pricing rules.",
      '- `{ "skillId": 14 }`: a skill link. Generated with that skill.',
      '- `{ "text", "amount", "periodDays" }`: Customize. Anything you leave out is generated. Your own text is never marked as AI.',
      "",
      'Add `nda` (`accept: true`, `fullName`, `address`, `city`, `state`, `phone`, `country`) for **Sign NDA and bid**: the project must carry the NDA upgrade; the proposal and price are checked first, then the NDA is signed in that name (`PUT /projects/0.1/projects/{id}/`, `action: sign_nda`; an NDA already signed is accepted), then the bid is sent. A signature is a legal agreement and cannot be undone here. Autobid never signs. The response\'s `nda` is `signed`, `already_signed`, `simulated` or null.',
      "",
      "The price must be inside the range Freelancer allows for the project. One bid per project per account. Manual bids do not count toward the autobid limit, and the kill switch does not stop them. Hourly projects are refused for now (`HOURLY_UNVERIFIED`).",
      "",
      "**While the server's `BIDS_LIVE` is off, nothing is sent to Freelancer: the bid is recorded with status `simulated`.**",
    ].join("\n"),
    returns: "The recorded bid: its status (`placed`, or `simulated` while `BIDS_LIVE` is off), amount, period, text and source.",
    headers: [idempotency],
    errors: {
      409: "`BID_EXISTS` (already bid on this project), `BID_IN_FLIGHT` (another bid for this account is being placed) or `IN_PROGRESS` (the same Idempotency-Key is still running). See `error.details.code`.",
      412: "A precondition failed. `error.details.code` is one of `NOT_AN_NDA_PROJECT`, `NDA_SIGN_FAILED`, `TOKEN_EXPIRED`, `RESTRICTED`, `TYPE_NOT_SUPPORTED`, `ALLOWANCE_USED`, `PREFERRED_ONLY`, `PROJECT_DELETED`, `QUALITY_FAILED`, or the reason a proposal or price could not be built.",
      429: "BidPilot is close to Freelancer's rate limit. `Retry-After` says when to retry. Nothing was sent.",
      502: "Freelancer could not be reached (`TRANSIENT`, nothing was sent), did not confirm an NDA signature (`NDA_SIGN_UNCONFIRMED`, no bid placed), or refused the bid for a reason BidPilot does not recognise (`REFUSED`, recorded).",
    },
  },
  "GET /accounts/{accountId}/bids": {
    summary: "Bid history (My Projects)",
    description: [
      "Bids recorded for the account, newest first, including failed and pending ones (their `status` and `errorCode` say what happened). Cursor paging: pass `meta.nextCursor` back as `cursor`. `meta.total` counts every row under the filter, not just this page.",
      "",
      "Narrow it with `status` (one of `placed`, `simulated`, `failed`, `pending`, `withdrawn`, `vanished`), `mode` (`auto` for autobid, `manual` for a person using BidPilot, `external` for a bid placed directly on freelancer.com) and `q` (a word of the project title, or a Freelancer project number). `state` on each row is `status` refined: a placed bid that Freelancer later deleted with its project is `vanished`, and one the bidder retracted is `withdrawn`. `reason` says in plain words why a failed bid did not go out.",
      "",
      "`from` and `to` are calendar dates (YYYY-MM-DD, inclusive, both or neither) read in the time zone `tz` (an IANA name such as Asia/Karachi, default UTC), so \"today\" means the person's today. A range may cover at most 92 days.",
      "",
      "Each row carries what was copied from the project when the bid was made: type, a short summary, skills, `seoUrl`/`link`, the client's country, city, rating and review count, plus `periodUnit` (`days` for fixed, `hr_week` for hourly — Freelancer's bid `period` means hours/week on hourly projects). Bids made before these were captured show null for the newer fields. `priceSource` says what set the amount (`skill_rule`, `category_rule`, `currency_rule`, `fixed_rule`, `formula`, or `manual` when the person typed it), `skill` is the skill the proposal was written around, `profile` the Freelancer profile it was linked to and `aiFallback` why an AI proposal became a template one. The proposal text is not in the list; open one bid for it.",
    ].join("\n"),
    returns: "A page of bids.",
    errors: { 400: "A half range, a backwards range, a range over 92 days, a bad date or an unknown time zone." },
  },
  "GET /accounts/{accountId}/bids/summary": {
    summary: "Bid history summary",
    description: [
      "The numbers above the bid history for the same dates (`from`, `to`, `tz`), `mode` and `q` as the list: `total` rows, rows per `states` (placed, simulated, failed, pending, withdrawn, vanished), and, for the bids that were sent, how many were sealed, written by AI, written from templates or placed directly on Freelancer.",
      "",
      "It does not take `status`: every state is counted, so each count is what choosing that state in the list would show. `averages` gives the average bid amount per currency (most bids first); amounts in different currencies are never mixed.",
    ].join("\n"),
    returns: "The counts and the averages.",
    errors: { 400: "A half range, a backwards range, a range over 92 days, a bad date or an unknown time zone." },
  },
  "GET /accounts/{accountId}/bids/stats": {
    summary: "Bids per day",
    description: [
      "Counts per calendar day for the dashboard (last 7 days by default, ending today in `tz`) and for the AI monthly log (pass a month as `from`/`to`). Days with no bids are listed as zero.",
      "",
      "Only bids actually made count (placed or simulated; never failed or pending). Each day splits into `ai`, `basic` (template bids made by BidPilot) and `external` (placed directly on Freelancer). `tokens` and `byModel` cover AI bids only.",
    ].join("\n"),
    returns: "The range, the days, totals, AI token use and the AI bids by model.",
    errors: { 400: "A half range, a backwards range, a range over 92 days, a bad date or an unknown time zone." },
  },
  "GET /accounts/{accountId}/bids/export": {
    summary: "Export bids to a spreadsheet",
    description:
      "The bids made on a range of calendar dates (`from` and `to`, both required, at most 31 days, read in `tz`) as an `.xlsx` file, newest first: times in the person's zone, the amount and currency, how it was made (BidPilot, edited by hand, or placed directly on Freelancer), and the status. Without `status` only bids that were sent are included (placed, simulated, withdrawn or vanished; never failed or pending); `status=all` adds failed and pending ones and any other `status` holds just that state, and `mode` and `q` narrow it as they do the list. Besides the original columns it has the result, the plain-words reason a bid failed, the profile, the skill, what set the price, and whether the proposal was AI or a template. Text is written as text, so a project title that begins with `=` is shown as written and never evaluated by Excel.",
    file: { mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", description: "The spreadsheet, as a download named bids-<from>-to-<to>.xlsx." },
    errors: { 400: "A missing or backwards range, more than 31 days, a bad date or an unknown time zone.", 412: "More than 5000 bids in the range (`error.details.code` is `TOO_MANY_ROWS`). Choose a shorter range." },
  },
  "GET /accounts/{accountId}/bids/{id}": {
    summary: "One bid in full",
    description: "The proposal text that was sent, the templates or AI template and model behind it, and every attempt at sending it (status, error, a plain-words `message` for the error, whether it could be retried), plus the list fields (`state`, `reason`, `priceSource`, `skill`, `profile`). Another account's bid answers 404.",
    returns: "The bid with its text and attempts.",
  },
  "GET /accounts/{accountId}/bids/allowance": {
    summary: "Remaining bids on the account's plan",
    description:
      "Freelancer's own count while it is fresh: read from the account every 15 minutes (`source` is `freelancer`, with `syncedAt`; it includes bids placed by hand on freelancer.com, and `limit` is the plan's bid limit). If that read is more than two hours old or has never worked, it is counted locally from the bids BidPilot placed since the account's reset day, against the allowance set on the account (`source` is `local`).",
    returns: "The allowance, how many bids remain and where the figures came from.",
  },

  "GET /accounts/{accountId}/bids/settings": {
    summary: "Bid settings (Sealed Bids, AI only)",
    description: "What applies to every bid the account makes, by autobid or by hand. `sealedBids` is the person's answer to \"Do you have unlimited sealed bids?\". `aiOnly` is whether the account bids with AI proposals only. An account that never saved the settings has both `false`.",
    returns: "The settings.",
  },
  "PUT /accounts/{accountId}/bids/settings": {
    summary: "Change the bid settings",
    description:
      "Send `sealedBids`, `aiOnly` or both; what is left out keeps its value. `aiOnly: true` makes every bid this account makes by autobid or a quick bid an AI proposal, and when the AI cannot write one (no provider, no AI template for the skill, the project fails the AI bid filters, a provider error or the quality check) the bid is not made and the reason is recorded, instead of a template standing in. A bid built by hand in Customize is the person's own choice and is not blocked. `sealedBids: true` seals every bid (its amount is hidden from other bidders) right after it is placed: BidPilot places the bid, then makes a second call to Freelancer (`PUT /bids/{id}/` with `action=seal`, which Freelancer's documentation does not list but which was verified live on 2026-12-01; Freelancer's fee list prices it at 0). A `sealed` field sent with the bid itself is ignored by Freelancer, so none is sent. If sealing fails the bid stays placed and open, its `sealed` is recorded false, and the Activity log says so. BidPilot cannot see an allowance of free sealed bids, so turn it on only if you are content for Freelancer to see sealed bids from this account. The setting is read at the moment of each bid, so a change applies to bids still waiting out the autobid delay. A bid's `sealed` in the history is what Freelancer confirmed (or, for a simulated bid, what was asked for), and the bid import keeps it equal to Freelancer's own list.",
    returns: "The saved settings.",
  },

  "GET /accounts/{accountId}/bids/nda-signer": {
    summary: "The details last used to sign an NDA",
    description: "The signer's name, address, city, state, phone and country as last used by Sign NDA and bid on this account, to fill the form in. Null until an NDA was signed (or its signing simulated).",
    returns: "`signer`, or null.",
  },

  // Activity
  "GET /accounts/{accountId}/activity": {
    summary: "Activity log (the Notifications page)",
    description: [
      "What happened on the account in a month, newest first, worded for people: autobid turned on or off, tokens, settings and template changes, and the signed-in person's own logins and logouts. Cursor paging: pass `meta.nextCursor` back as `cursor`; `meta.month` is the month shown.",
      "",
      "`month` is YYYY-MM and defaults to the current month in `tz` (an IANA zone, default UTC). `importance` is `important` (autobid on and off, automatic stops, token and restriction events, the kill switch, password changes) or `other`; leave it out for both. `kind` names the icon to show.",
      "",
      "Bids are not here (they have their own history), and neither are failed logins, which belong to no person. An entry records only the facts of what happened, never the text of a template or any secret.",
    ].join("\n"),
    returns: "A page of entries with their message, importance and icon.",
    errors: { 400: "A bad month, importance, time zone, limit or cursor." },
  },

  // Profiles (the account's Freelancer general profile and sub-profiles)
  "GET /accounts/{accountId}/profiles": {
    summary: "List the synced profiles",
    description:
      "The general profile first, then the sub-profiles by name. Each has the skills selected on it, `defaultDescription` (what Freelancer says), `customDescription` (what was written in BidPilot, or null) and `description`, the one AI matching reads. `aiMatch` says whether AI project match is on and whether it can have any effect. Nothing here calls Freelancer; use `POST /profiles/sync` to refresh.",
    returns: "`{ aiMatch: { enabled, active, inactiveReason }, syncedAt, profiles }`.",
  },
  "POST /accounts/{accountId}/profiles/sync": {
    summary: "Refresh the profiles from Freelancer",
    description:
      "Reads the general profile (skills and blurb) and the sub-profiles, and stores them. Custom descriptions are never changed. If the sub-profile call fails, the general profile is still stored, the sub-profiles already stored are left as they were, and `subProfilesError` says what went wrong. The sub-profile response has not been verified against the live API, so entries it cannot read are counted in `unreadable`. At most 6 refreshes a minute per person.",
    errors: { 412: "The account has no usable token.", 429: "Too many refreshes, or BidPilot's own Freelancer budget is used up.", 502: "Freelancer could not be reached or refused the profile call." },
    returns: "`{ subProfiles, added, removed, unreadable, subProfilesError }`.",
  },
  "GET /accounts/{accountId}/profiles/ai-match": { summary: "Is AI project match on?", returns: "`{ enabled, active, inactiveReason }`." },
  "PUT /accounts/{accountId}/profiles/ai-match": {
    summary: "Turn AI project match on or off",
    description:
      "When on, autobid asks the AI before each bid whether the project fits one of the synced profiles, and does not bid when none fits or when the AI cannot answer. It has no effect (`active` is false) while no AI provider is configured or no profiles are synced, and bids then go ahead as usual. Manual bids are never blocked by it.",
    returns: "The new status.",
  },
  "PUT /accounts/{accountId}/profiles/{profileId}/description": {
    summary: "Customise a profile's description",
    description: "Overrides the Freelancer description for AI matching. Send `null` or blank text to go back to Freelancer's. The override survives refreshes. A description longer than 4000 characters is refused (400).",
    errors: { 404: "No such profile on this account." },
    returns: "The updated profile.",
  },

  // Setup checks and reference lists
  "GET /accounts/{accountId}/setup-checks": {
    summary: "What is missing before bids will be good",
    description:
      "For the \"fix your templates\" and \"fix your AI templates\" notices: among the skills autobid would use (included and switched on), those with no template (their paragraph would be empty) and those with no AI template (an AI bid would fall back to templates).",
    returns: "The counts and the skills in each list.",
  },
  "GET /meta/catalogs": {
    summary: "Lists the pages need: wildcards, countries, languages, currencies",
    description: "Static lists that do not depend on an account, so the front end and the backend always agree on codes. Wildcards say how each is written in a template and whether basic and AI templates may use it. The currency list is the nine the reference product offers.",
    returns: "The four lists.",
  },

  // Events
  "GET /events": {
    summary: "Live notifications (server-sent events)",
    description:
      "A stream that stays open. Events: `ready` (sent once when the stream is open), `project.matched`, `project.updated` (live Freelancer facts changed — bid count, status, client, …), and `bid.result`. A comment line is sent every 25 seconds to keep it alive. At most 5 streams per user. `accountId` limits it to one of your accounts. **Swagger UI cannot show a stream well; use `curl -N` or the browser's `EventSource`.**",
    stream: "A `text/event-stream`. Each event has an `event:` name and a JSON `data:` line.",
  },

  // Admin
  "GET /admin/kill-switch": { summary: "Kill switch status", description: "While a switch is on, autobid places nothing for that scope (manual bids are not affected).", returns: "The state of the global switch and of per-account switches." },
  "PUT /admin/kill-switch": { summary: "Switch autobid off", description: "Omit `accountId` for the global switch. Bids already queued check it again before sending.", returns: "The new state.", errors: { 404: "Unknown account." } },
  "DELETE /admin/kill-switch": { summary: "Switch autobid back on", description: "Omit `accountId` to clear the global switch.", returns: "The new state.", errors: { 404: "Unknown account." } },
  "GET /admin/users": { summary: "List people", description: "Everyone who can sign in, with how many Freelancer accounts each owns. No passwords, secrets or recovery codes.", returns: "The users." },
  "POST /admin/users": {
    summary: "Create a person",
    description: "You choose the first password. The person must replace it when they first sign in (`mustChangePassword`). They sign in with their email. Connect their Freelancer account with `POST /admin/users/{userId}/accounts`.",
    status: 201,
    returns: "The new user.",
    errors: { 409: "A user with this email already exists." },
  },
  "PATCH /admin/users/{userId}": {
    summary: "Change a person's role or switch their sign-in off or on",
    description:
      "Send `role`, `disabled`, or both. Disabling signs the person out everywhere, closes their live event streams and pauses their active accounts, so nothing bids, polls or imports for them. Enabling resumes the accounts that were paused because of the disable (and only those). Demoting takes effect on the next request.",
    returns: "The updated user.",
    errors: { 404: "Unknown user.", 409: "This is the last active administrator: it can be neither demoted nor disabled (`error.details.code` is `LAST_ADMIN`)." },
  },
  "POST /admin/users/{userId}/reset-password": {
    summary: "Set a new password for a person",
    description: "Signs them out everywhere. They must replace the password you chose when they next sign in.",
    returns: "`{ reset: true }`.",
    errors: { 404: "Unknown user." },
  },
  "POST /admin/users/{userId}/reset-2fa": {
    summary: "Turn off a person's two-factor sign-in",
    description: "For someone who lost their authenticator. Sign-in goes back to the password alone, they are signed out everywhere, and they can set two-factor up again.",
    returns: "`{ reset: true }`.",
    errors: { 404: "Unknown user." },
  },
  "POST /admin/users/{userId}/accounts": {
    summary: "Connect a Freelancer account for a person",
    description: "Checks the token against Freelancer (that it works, and that it may manage bids), stores it encrypted and makes the person its owner. If they already own this Freelancer account, its token is replaced. `tokenGeneratedAt` says when the token was generated (see `POST /accounts`). The token is never returned or logged.",
    status: 201,
    returns: "The account.",
    errors: {
      404: "Unknown user.",
      409: "The person is disabled (`error.details.code` is `USER_DISABLED`), or this Freelancer account belongs to someone else.",
      502: "Freelancer could not be reached to check the token. (A token Freelancer rejects is a 400 on `token`.)",
    },
  },
  "GET /admin/accounts": { summary: "All Freelancer accounts", description: "Every person's accounts with the owner's email, status, whether autobid is on, and token state (never the token). An overview only: another person's account pages stay closed to you.", returns: "The accounts." },
  "GET /admin/poller": {
    summary: "How the shared poller is doing",
    description:
      "Whose token the last poll used (`system` for the system token set in the ingest worker's environment, or a connected `account`), how it went, and whether Freelancer refused the system token (`rejected`). With a system token set there is no fallback: a refusal stops polling until the token is fixed. `systemToken` says when that token expires (30 days from the day it was generated) once the operator has said, in the ingest worker's settings, when it was generated: `daysLeft`, `expiringSoon` (5 days or fewer) and `expired`; all null until then.",
    returns: "The poller status.",
  },
};
