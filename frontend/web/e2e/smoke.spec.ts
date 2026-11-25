import { expect, test } from "@playwright/test";
import { attachErrorGuards, blockFreelancer, gotoNav, openAccountMenu } from "./helpers";

test.describe.configure({ mode: "serial" });

test.describe("BidPilot SPA smoke", () => {
  test.beforeEach(async ({ page }) => {
    await blockFreelancer(page);
  });

  test("auth session persists and account shell renders", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "My Bids" })).toBeVisible();
    await expect(page.getByText("BidPilot").first()).toBeVisible();
    await expect(page.getByText("Getting Started Checklist")).toBeVisible();
    await expect(page.getByLabel("Account switcher")).toBeVisible();
    await expect(page.getByLabel("Notification sound")).toBeVisible();

    await openAccountMenu(page);
    await expect(page.getByRole("menuitem", { name: "Log out" })).toBeVisible();

    await gotoNav(page, "Account");
    await expect(page.getByRole("heading", { name: "Account & Security" })).toBeVisible();
    await expect(page.getByText(/Two-factor authentication/i)).toBeVisible();
    await expect(page.getByText(/2FA (on|off)/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Connect Freelancer account" })).toBeVisible();
    guards.assertClean();
  });

  test("search projects filters, SSE status, and preview customize path", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Search Projects");
    await expect(page.getByRole("heading", { name: "Search Projects" })).toBeVisible();
    await expect(page.getByTestId("sse-status")).toContainText(/SSE:/);
    await expect(page.getByText("Filter Policies")).toBeVisible();

    await page.getByText("Would bid", { exact: true }).click();
    await page.getByText("Fixed Price", { exact: true }).click();
    await page.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForTimeout(400);

    const cards = page.getByTestId("feed-card");
    const count = await cards.count();
    if (count > 0) {
      await cards.first().getByRole("button", { name: "Preview" }).click();
      const dialog = page.getByRole("dialog", { name: "Customize bid" });
      if (await dialog.isVisible().catch(() => false)) {
        await expect(dialog.getByLabel("Proposal text")).toBeVisible();
        await page.route("**/api/v1/accounts/*/projects/*/bids", async (route) => {
          if (route.request().method() === "POST") {
            await route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify({ data: { bid: { status: "simulated", amount: 100 }, simulated: true, replayed: false }, meta: {} }),
            });
            return;
          }
          await route.continue();
        });
        await dialog.getByRole("button", { name: "Place customized bid" }).click();
      }
    } else {
      await expect(page.getByText(/No matching projects right now/i)).toBeVisible();
    }
    guards.assertClean();
  });

  test("bids history range, stats, and view bid", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Bids");
    await expect(page.getByRole("heading", { name: "Bid History" })).toBeVisible();
    await expect(page.getByLabel("Bids from date")).toBeVisible();
    await expect(page.getByLabel("Bids to date")).toBeVisible();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("bids-stats")).toBeVisible();

    const rows = page.getByTestId("bid-row");
    if ((await rows.count()) > 0) {
      await rows.first().getByRole("button", { name: "View bid" }).click();
      await expect(page.getByRole("dialog", { name: "Bid detail" })).toBeVisible();
    }
    guards.assertClean();
  });

  test("skills view, bulk controls, and priority", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Skills");
    await expect(page.getByRole("heading", { name: "Included Skills", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Excluded Skills", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sync Skills" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reset priority" })).toBeVisible();
    await expect(page.getByTestId("skill-row").first()).toBeVisible();
    guards.assertClean();
  });

  test("skill sets CRUD", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Skill Sets");
    await expect(page.getByRole("heading", { name: "Skill Sets", exact: true })).toBeVisible();

    const setName = `E2E ${Date.now()}`;
    await page.getByLabel("Skill set name").fill(setName);
    const firstSkillRow = page.locator(".bp-skill-multi__row").first();
    if (await firstSkillRow.isVisible().catch(() => false)) {
      await firstSkillRow.locator("label").click();
      const createWait = page.waitForResponse(
        (r) => r.url().includes("/skill-sets") && r.request().method() === "POST" && r.ok(),
      );
      await page.getByRole("button", { name: "Create" }).click();
      await createWait;

      const createdRow = page.getByTestId("skill-set-row").filter({ hasText: setName });
      await expect(createdRow).toBeVisible();
      await createdRow.getByRole("button", { name: "Delete" }).click();
      const deleteWait = page.waitForResponse(
        (r) => r.url().includes("/skill-sets/") && r.request().method() === "DELETE" && r.ok(),
      );
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await deleteWait;
    }
    guards.assertClean();
  });

  test("templates and AI wizard controls render", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Templates");
    await expect(page.getByRole("heading", { name: "Templates", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ensure defaults" })).toBeVisible();
    await page.getByRole("button", { name: "Ensure defaults" }).click();
    await expect(page.getByText("Default categories ready")).toBeVisible({ timeout: 5000 });

    await gotoNav(page, "AI Templates");
    await expect(page.getByRole("heading", { name: "AI Templates", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate draft" })).toBeVisible();
    guards.assertClean();
  });

  test("budget, keywords, client filters, and AI filter inheritance save", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Budget");
    await expect(page.getByRole("heading", { name: "Project Budget" })).toBeVisible();
    await expect(page.getByLabel("Min fixed budget")).toBeVisible();
    const bidSave = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Submit" }).click();
    await bidSave;

    await gotoNav(page, "Keywords");
    await expect(page.getByRole("heading", { name: "Excluded Keywords", exact: true })).toBeVisible();
    const kwSave = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Submit" }).click();
    await kwSave;

    await gotoNav(page, "Client Filters");
    await expect(page.getByRole("heading", { name: "Client Filters" })).toBeVisible();
    await expect(page.getByLabel("Minimum projects")).toBeVisible();
    await expect(page.getByLabel("Blacklisted clients")).toBeVisible();

    await gotoNav(page, "AI Bids");
    await expect(page.getByText("Inherit from bid filters", { exact: true })).toBeVisible({ timeout: 5000 });
    const minFixedCb = page.getByText("Min fixed budget", { exact: true });
    await minFixedCb.click();
    const aiSave1 = page.waitForResponse(
      (r) => r.url().includes("/filters/ai") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Save" }).click();
    await aiSave1;

    await minFixedCb.click();
    const aiSave2 = page.waitForResponse(
      (r) => r.url().includes("/filters/ai") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Save" }).click();
    await aiSave2;
    guards.assertClean();
  });

  test("pricing settings save round-trip", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Pricing");
    await expect(page.getByRole("heading", { name: /Bid Price/i })).toBeVisible();
    const saveWait = page.waitForResponse(
      (r) => r.url().includes("/pricing") && r.request().method() === "PUT" && r.ok(),
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await saveWait;
    await expect(page.getByText(/Budget tiers \(USD\)/i)).toBeVisible();
    await expect(page.getByText(/Quick-fill from Freelancer budget tiers/i)).toBeVisible();
    await expect(page.getByText(/Currency-specific price rules/i)).toBeVisible();
    guards.assertClean();
  });

  test("autobid settings and schedules CRUD", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Autobid");
    await expect(page.getByRole("heading", { name: "Autobidding" })).toBeVisible();
    const autobidSave = page.waitForResponse(
      (r) => r.url().includes("/autobid") && r.request().method() === "PUT" && r.ok(),
    );
    await page.getByRole("button", { name: "Save settings" }).click();
    await autobidSave;

    await gotoNav(page, "Schedules");
    await expect(page.getByRole("heading", { name: "Autobidding Schedules" })).toBeVisible();
    await page.getByLabel("Schedule start", { exact: true }).selectOption("10");
    await page.getByLabel("Schedule start minute", { exact: true }).selectOption("30");
    await page.getByLabel("Timezone", { exact: true }).selectOption("UTC");
    const addSched = page.waitForResponse(
      (r) => r.url().includes("/autobid/schedules") && r.request().method() === "POST" && r.ok(),
    );
    await page.getByRole("button", { name: "Add schedule" }).click();
    await addSched;

    const createdRow = page.getByText(/at 10:30/).first();
    await expect(createdRow).toBeVisible();
    await page.getByRole("button", { name: "Delete" }).last().click();
    const delSched = page.waitForResponse(
      (r) => r.url().includes("/autobid/schedules/") && r.request().method() === "DELETE" && r.ok(),
    );
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await delSched;
    guards.assertClean();
  });

  test("activity month and Important/Other tabs", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Activity");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByLabel("Activity month")).toBeVisible();
    await page.getByText("Important", { exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByText("Other", { exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByText("All", { exact: true }).click();
    guards.assertClean();
  });
});
