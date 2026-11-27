import { expect, type Page, type ConsoleMessage } from "@playwright/test";

export function attachErrorGuards(page: Page): { assertClean: () => void } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedApis: string[] = [];

  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  // Aborted in-flight fetches on SPA navigations are normal; only HTTP 4xx/5xx responses matter.
  page.on("response", (res) => {
    const url = res.url();
    if (!url.includes("/api/v1/")) return;
    if (res.status() >= 400) failedApis.push(`${res.request().method()} ${url} -> ${res.status()}`);
  });

  return {
    assertClean: () => {
      const noisy = consoleErrors.filter(
        (t) => !/favicon|Download the React DevTools|Encountered a script tag while rendering React component/i.test(t),
      );
      expect(noisy, `console errors: ${noisy.join(" | ")}`).toEqual([]);
      expect(pageErrors, `page errors: ${pageErrors.join(" | ")}`).toEqual([]);
      const bad = failedApis.filter((s) => !s.includes("/auth/me -> 401"));
      expect(bad, `API failures: ${bad.join(" | ")}`).toEqual([]);
    },
  };
}

/** Block any accidental calls out to Freelancer.com during browser smoke. */
export async function blockFreelancer(page: Page): Promise<void> {
  await page.route(/freelancer\.com/i, async (route) => {
    await route.fulfill({ status: 204, body: "" });
  });
}

/** Bidman-parity IA paths (topbar + settings rail). */
const routes: Record<string, string> = {
  Dashboard: "/",
  "Search Projects": "/projects",
  Feed: "/projects",
  Bids: "/bids",
  Skills: "/settings/skills",
  "Skill Sets": "/settings/skill-sets",
  Templates: "/settings/templates",
  "Template Categories": "/settings/template-categories",
  "AI Templates": "/settings/ai-templates",
  Budget: "/settings/budget",
  Keywords: "/settings/keywords",
  "Client Filters": "/settings/client",
  "AI Bids": "/settings/ai-bids",
  "AI Project Match": "/settings/ai-project-match",
  "Freelancer Profiles": "/settings/freelancer-profiles",
  Pricing: "/settings/bid-price",
  Period: "/settings/period",
  "Sealed Bids": "/settings/sealed-bids",
  Autobid: "/settings/autobid",
  Schedules: "/settings/schedules",
  Activity: "/settings/notifications",
  Account: "/settings/account",
  Users: "/settings/users",
  // Legacy aliases used by older tests
  Filters: "/settings/budget",
};

/** Prefer path navigation: EventSource keeps "networkidle" from ever settling. */
export async function gotoNav(page: Page, name: string): Promise<void> {
  const path = routes[name];
  if (path) {
    await page.goto(path);
  } else {
    await page.getByRole("link", { name }).click();
  }
  await page.waitForLoadState("domcontentloaded");
}

export async function openAccountMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Account menu" }).click();
}
