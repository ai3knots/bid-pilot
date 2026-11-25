import type { ClientFacts, ListingType, ProjectFacts } from "./projects.types.js";
import { LISTING_KEYS, LISTING_TYPES } from "./projects.types.js";

/** Where a project lives on freelancer.com, from the path Freelancer gave us. Null when we have none or it looks odd. */
export function projectLink(seoUrl: string | null): string | null {
  return seoUrl && SAFE_PATH.test(seoUrl) && !seoUrl.split("/").includes("..") ? `https://www.freelancer.com/projects/${seoUrl}` : null;
}
const SAFE_PATH = /^[A-Za-z0-9_./%~-]+$/;

/** Which listing types a project carries. The client's flags (the details call) win over the search result's. */
export function listingOf(project: Pick<ProjectFacts, "upgrades">, client: Pick<ClientFacts, "upgrades"> | null): Record<ListingType, boolean> & { preferredOnly: boolean } {
  const flag = (key: string): boolean => (client && key in client.upgrades ? client.upgrades[key] === true : project.upgrades[key] === true);
  const out = Object.fromEntries(LISTING_TYPES.map((t) => [t, flag(LISTING_KEYS[t])])) as Record<ListingType, boolean>;
  return { ...out, preferredOnly: flag("pf_only") };
}

const FREELANCER_HOSTS = new Set(["www.freelancer.com", "freelancer.com"]);

/**
 * The path after /projects/ in a link to a project on freelancer.com ("software-development/Fix-Bug"), or null when the text is
 * not such a link. Only freelancer.com addresses are accepted: the path is used to look the project up, nothing is fetched.
 */
export function seoPathFromLink(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !FREELANCER_HOSTS.has(url.hostname.toLowerCase())) return null;
  const match = /^\/projects\/(.+?)\/?$/.exec(url.pathname);
  const path = match?.[1];
  return path && SAFE_PATH.test(path) && !path.split("/").includes("..") ? path : null;
}
