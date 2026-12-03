// How a recorded action reads on the Activity page: its message, whether it is "Important", and which icon it takes.
// Pure: an action and its details in, words out. The audit log stays a record of facts; this is only how they are shown.

/** The icon names the reference product's activity page uses. */
export type ActivityKind = "bidding" | "expiring" | "fingerprint" | "login-fail" | "login" | "logout" | "renewal" | "setting" | "template" | "thumbsup";
export type Importance = "important" | "other";

export interface ActivityDescription {
  importance: Importance;
  kind: ActivityKind;
  message: string;
}

type Details = Record<string, unknown>;
interface Rule {
  importance: Importance | ((d: Details) => Importance);
  kind: ActivityKind;
  message: (d: Details) => string;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const kindLabel = (d: Details): string => (d["kind"] === "ai" ? "AI" : "Bid");
const withReason = (base: string, d: Details): string => (text(d["reason"]) ? `${base}: ${text(d["reason"])}` : base);

/** The three actions a thing can have done to it: added, changed, deleted. */
const crud = (key: string, noun: string, kind: ActivityKind = "template"): Record<string, Rule> => ({
  [`${key}.created`]: { importance: "other", kind, message: () => `${noun} added` },
  [`${key}.updated`]: { importance: "other", kind, message: () => `${noun} changed` },
  [`${key}.deleted`]: { importance: "other", kind, message: () => `${noun} deleted` },
});

const RULES: Record<string, Rule> = {
  // Signing in and out (not tied to one account, so they show on every account's page of the person who did them).
  "auth.login": {
    importance: "other",
    kind: "login",
    message: (d) => (d["secondFactor"] === "recovery" ? "Logged in using password and a recovery code" : d["secondFactor"] === "totp" ? "Logged in using password and an authenticator code" : "Logged in using password"),
  },
  "auth.2fa_enabled": { importance: "important", kind: "fingerprint", message: () => "Two-factor sign-in turned on" },
  "auth.2fa_disabled": { importance: "important", kind: "fingerprint", message: () => "Two-factor sign-in turned off" },
  "auth.2fa_failed": { importance: "important", kind: "login-fail", message: () => "A wrong two-factor code was entered" },
  "auth.recovery_code_used": { importance: "important", kind: "fingerprint", message: (d) => (num(d["remaining"]) !== undefined ? `A recovery code was used (${plural(num(d["remaining"]) ?? 0, "code")} left)` : "A recovery code was used") },
  "auth.logout": { importance: "other", kind: "logout", message: () => "Logged out" },
  "auth.password_changed": { importance: "important", kind: "fingerprint", message: (d) => (num(d["otherSessionsRevoked"]) ? `Password changed, ${plural(num(d["otherSessionsRevoked"]) ?? 0, "other session")} signed out` : "Password changed") },

  // People (an administrator's actions; shown on the administrator's own activity page)
  "user.created": { importance: "important", kind: "thumbsup", message: (d) => (text(d["role"]) === "admin" ? "Administrator created" : "User created") },
  "user.role_changed": { importance: "important", kind: "setting", message: (d) => (text(d["role"]) === "admin" ? "A user was made an administrator" : "A user was made an operator") },
  "user.disabled": { importance: "important", kind: "login-fail", message: () => "A user's sign-in was disabled" },
  "user.enabled": { importance: "important", kind: "thumbsup", message: () => "A user's sign-in was enabled" },
  "user.password_reset": { importance: "important", kind: "fingerprint", message: () => "A user's password was reset" },
  "user.2fa_reset": { importance: "important", kind: "fingerprint", message: () => "A user's two-factor sign-in was turned off" },

  // Autobidding
  "autobid.updated": {
    importance: (d) => (d["change"] === "turned_on" || d["change"] === "turned_off" ? "important" : "other"),
    kind: "bidding",
    message: (d) => (d["change"] === "turned_on" ? "Auto bidding turned on" : d["change"] === "turned_off" ? "Auto bidding turned off" : "Auto bidding settings changed"),
  },
  "autobid.stopped": { importance: "important", kind: "bidding", message: (d) => withReason("Auto bidding stopped", d) },
  "autobid.scheduled_started": {
    importance: "important",
    kind: "bidding",
    message: (d) => {
      const hours = num(d["stopAfterHours"]);
      const bids = num(d["stopAfterBids"]);
      const limits = [hours !== undefined ? plural(hours, "hour") : null, bids !== undefined ? plural(bids, "bid") : null].filter(Boolean);
      return `Scheduled auto bidding turned on${limits.length ? `. Stops after ${limits.join(" or ")}, whichever happens first` : ""}`;
    },
  },
  "autobid.scheduled_skipped": { importance: "important", kind: "bidding", message: (d) => withReason("Scheduled auto bidding did not start", d) },
  ...crud("autobid_schedule", "Autobid schedule", "bidding"),
  "killswitch.activated": { importance: "important", kind: "bidding", message: (d) => withReason(`Kill switch turned on${d["scope"] === "global" ? " for every account" : ""}`, d) },
  "killswitch.cleared": { importance: "important", kind: "bidding", message: (d) => `Kill switch turned off${d["scope"] === "global" ? " for every account" : ""}` },

  // The Freelancer account and its token
  "account.connected": { importance: "other", kind: "thumbsup", message: (d) => (d["byAdmin"] === true ? "Freelancer account connected by an administrator" : "Freelancer account connected") },
  "account.updated": { importance: "other", kind: "setting", message: () => "Account settings changed" },
  "account.owner_disabled": { importance: "important", kind: "login-fail", message: () => "Account paused because its owner's sign-in was disabled" },
  "account.owner_enabled": { importance: "important", kind: "thumbsup", message: () => "Account resumed because its owner's sign-in was enabled again" },
  "account.restricted": { importance: "important", kind: "login-fail", message: (d) => withReason("Account stopped after a Freelancer restriction", d) },
  "token.replaced": { importance: "important", kind: "renewal", message: () => "Freelancer token replaced" },
  "account.sanctions_reported": { importance: "important", kind: "login-fail", message: () => "Freelancer lists a sanction for this account" },
  // What Freelancer answered to a bid that is about the account, or about what was sent (not about one project)
  "bid.account_stopped": { importance: "important", kind: "login-fail", message: (d) => `Auto bidding stopped: Freelancer refused a bid because of the account${text(d["code"]) ? ` (${text(d["code"])})` : ""}` },
  "bid.rejected_content": { importance: "important", kind: "login-fail", message: (d) => `Freelancer rejected what a bid contained${text(d["code"]) ? ` (${text(d["code"])})` : ""}; check the templates` },
  "bid.seal_failed": { importance: "important", kind: "bidding", message: (d) => `A bid was placed but could not be sealed${text(d["error"]) ? ` (${text(d["error"])})` : ""}; it stands as an open bid` },
  "nda.signed": { importance: "important", kind: "bidding", message: (d) => `${d["outcome"] === "already_signed" ? "An NDA was already signed" : "An NDA was signed in the account's name"}${typeof d["freelancerProjectId"] === "number" ? ` (project ${d["freelancerProjectId"]})` : ""}` },
  "nda.simulated": { importance: "other", kind: "bidding", message: () => "Signing an NDA was simulated; nothing was sent to Freelancer" },
  "nda.sign_failed": { importance: "important", kind: "bidding", message: (d) => `An NDA could not be signed${text(d["error"]) ? ` (${text(d["error"])})` : ""}; no bid was placed` },
  "bid.vanished": { importance: "other", kind: "bidding", message: () => "A placed bid is no longer on Freelancer (its project was deleted)" },
  "token.expired": { importance: "important", kind: "expiring", message: () => "Freelancer token expired" },

  // Settings
  "filters.updated": { importance: "other", kind: "setting", message: (d) => `${kindLabel(d)} filters changed` },
  "bid_settings.updated": { importance: "other", kind: "setting", message: (d) => [d["sealedBids"] === undefined ? null : d["sealedBids"] === true ? "Sealed bids turned on" : "Sealed bids turned off", d["aiOnly"] === undefined ? null : d["aiOnly"] === true ? "AI-only bidding turned on" : "AI-only bidding turned off"].filter(Boolean).join("; ") },
  "pricing.updated": { importance: "other", kind: "setting", message: () => "Pricing settings changed" },
  "price_rules.replaced": { importance: "other", kind: "setting", message: () => "Price rules changed" },
  "currency_price_rules.replaced": { importance: "other", kind: "setting", message: () => "Prices in other currencies changed" },
  "scoped_price_rules.replaced": { importance: "other", kind: "setting", message: () => "Skill, skill set and category prices changed" },
  "categories.refreshed": { importance: "other", kind: "setting", message: () => "Freelancer categories loaded" },
  "period_rules.replaced": { importance: "other", kind: "setting", message: () => "Project period rules changed" },
  "skills.synced": { importance: "other", kind: "setting", message: (d) => `Skills synced from Freelancer${num(d["added"]) || num(d["removed"]) ? ` (${num(d["added"]) ?? 0} added, ${num(d["removed"]) ?? 0} removed)` : ""}` },
  "skills.bulk_updated": { importance: "other", kind: "setting", message: (d) => `${plural(num(d["count"]) ?? 0, "skill")} ${d["state"] === "excluded" ? "excluded" : d["state"] === "included" ? "included" : d["enabled"] === false ? "switched off" : "switched on"}` },
  "profiles.synced": { importance: "other", kind: "setting", message: (d) => (text(d["subProfilesError"]) ? "Profiles refreshed from Freelancer (sub-profiles could not be read)" : `Profiles refreshed from Freelancer (${plural(num(d["subProfiles"]) ?? 0, "sub-profile")})`) },
  "profiles.description_updated": { importance: "other", kind: "setting", message: (d) => (d["reset"] === true ? `Profile description reset to Freelancer's${text(d["profile"]) ? `: ${text(d["profile"])}` : ""}` : `Profile description customised${text(d["profile"]) ? `: ${text(d["profile"])}` : ""}`) },
  "profiles.ai_match_updated": { importance: "other", kind: "setting", message: (d) => `AI project match turned ${d["enabled"] === true ? "on" : "off"}` },
  "skill.created": { importance: "other", kind: "setting", message: () => "Skill added" },
  "skill.updated": { importance: "other", kind: "setting", message: () => "Skill changed" },
  "skill.deleted": { importance: "other", kind: "setting", message: () => "Skill removed" },
  "skill.priority_changed": { importance: "other", kind: "setting", message: () => "Skill priority changed" },
  "skill.priority_reset": { importance: "other", kind: "setting", message: () => "Skill priority reset" },
  ...crud("skill_set", "Skill set", "setting"),
  ...crud("template", "Template"),
  ...crud("template_category", "Template category"),
  "template_category.moved": { importance: "other", kind: "template", message: () => "Template category moved" },
  "template_category.defaults_created": { importance: "other", kind: "template", message: () => "Default template categories added" },
  ...crud("ai_template", "AI template"),
};

const IMPORTANT_ALWAYS = Object.entries(RULES)
  .filter(([, r]) => r.importance === "important")
  .map(([action]) => action);

/** Every action whose entries are important whatever their details say (the SQL for the Important tab uses it). */
export const IMPORTANT_ACTIONS: readonly string[] = IMPORTANT_ALWAYS;

/** An unknown action is shown as plain words rather than hidden or breaking the page: "some.thing_done" becomes "Some thing done". */
const humanise = (action: string): string => {
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Something happened";
};

export function describeAction(action: string, details: Details = {}): ActivityDescription {
  const rule = RULES[action];
  if (!rule) return { importance: "other", kind: "setting", message: humanise(action) };
  return { importance: typeof rule.importance === "function" ? rule.importance(details) : rule.importance, kind: rule.kind, message: rule.message(details) };
}
