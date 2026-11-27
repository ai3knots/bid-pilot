/** Bidman-parity IA: topbar + settings rail (BidPilot branding). */

export const topNav = [
  { to: "/", label: "My Bids", end: true },
  { to: "/projects", label: "Search Projects" },
  { to: "/bids", label: "Bid History" },
] as const;

export type SettingsLink = { to: string; label: string; adminOnly?: boolean };

export const settingsGroups: { title?: string; items: SettingsLink[] }[] = [
  {
    items: [
      { to: "/settings/skills", label: "Skills" },
      { to: "/settings/skill-sets", label: "Skill Sets" },
      { to: "/settings/autobid", label: "Autobidding" },
      { to: "/settings/schedules", label: "Autobidding Schedules" },
      { to: "/settings/ai-bids", label: "AI Bids Settings" },
      { to: "/settings/ai-project-match", label: "AI Project Match" },
    ],
  },
  {
    title: "Manage Templates",
    items: [
      { to: "/settings/template-categories", label: "Template Categories" },
      { to: "/settings/templates", label: "Templates" },
      { to: "/settings/ai-templates", label: "AI Templates" },
    ],
  },
  {
    title: "Project Filters",
    items: [
      { to: "/settings/countries", label: "Countries" },
      { to: "/settings/languages", label: "Languages" },
      { to: "/settings/currencies", label: "Currencies" },
      { to: "/settings/client", label: "Client Filters" },
      { to: "/settings/keywords", label: "Excluded Keywords" },
      { to: "/settings/budget", label: "Project Budget" },
    ],
  },
  {
    title: "Bid Settings",
    items: [
      { to: "/settings/bid-price", label: "Bid Price" },
      { to: "/settings/period", label: "Project Period" },
      { to: "/settings/sealed-bids", label: "Sealed Bids" },
    ],
  },
  {
    items: [
      { to: "/settings/freelancer-profiles", label: "Freelancer Profiles" },
      { to: "/settings/ai-log", label: "AI Bids Log" },
      { to: "/settings/notifications", label: "Notifications" },
      { to: "/settings/users", label: "Users", adminOnly: true },
      { to: "/settings/account", label: "Account & Security" },
    ],
  },
];

/** The settings links a person may see: pages only an administrator can use are left out for everyone else. */
export function settingsGroupsFor(isAdmin: boolean): typeof settingsGroups {
  return settingsGroups.map((g) => ({ ...g, items: g.items.filter((i) => isAdmin || !i.adminOnly) })).filter((g) => g.items.length > 0);
}

/** Old flat routes → new settings paths (bookmarks + e2e). */
export const legacyRedirects: Record<string, string> = {
  "/skills": "/settings/skills",
  "/templates": "/settings/templates",
  "/filters": "/settings/client",
  "/pricing": "/settings/bid-price",
  "/autobid": "/settings/autobid",
  "/activity": "/settings/notifications",
  "/account": "/settings/account",
};
