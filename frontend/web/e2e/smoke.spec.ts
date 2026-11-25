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
    await expect(page.getByLabel("Account switcher")).toBeVisible();

    await openAccountMenu(page);
    await expect(page.getByRole("menuitem", { name: "Log out" })).toBeVisible();

    await gotoNav(page, "Account");
    await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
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

    await page.getByLabel("Decision filter", { exact: true }).check();
    await page.getByLabel("Project type fixed").check();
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
      await expect(page.getByText(/No projects yet/i)).toBeVisible();
    }
    guards.assertClean();
  });

  test("bids history range, stats, and view bid", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Bids");
    await expect(page.getByRole("heading", { name: "Bid history" })).toBeVisible();
    await expect(page.getByLabel("Bids from date")).toBeVisible();
    await expect(page.getByLabel("Bids to date")).toBeVisible();
    await page.getByRole("button", { name: "Apply range" }).click();
    await expect(page.getByTestId("bids-stats")).toBeVisible();

    const rows = page.getByTestId("bid-row");
    if ((await rows.count()) > 0) {
      await rows.first().getByRole("button", { name: "View bid" }).click();
      await expect(page.getByRole("dialog", { name: "Bid detail" })).toBeVisible();
    }
    guards.assertClean();
  });

  test("skills toggles and priority", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Skills");
    await expect(page.getByRole("heading", { name: "Skills" })).toBeVisible();

    await page.getByRole("button", { name: "Priority" }).click();
    await expect(page.getByRole("dialog", { name: "Skill priority" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    const rows = page.getByTestId("skill-row");
    if ((await rows.count()) > 0) {
      const first = rows.first();
      const toggle = first.getByText("Make excluded").or(first.getByText("Make included"));
      if (await toggle.isVisible()) await toggle.click();
    }
    guards.assertClean();
  });

  test("skill sets CRUD", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Skill Sets");
    await expect(page.getByRole("heading", { name: "Skill Sets" })).toBeVisible();

    await page.getByLabel("Skill set name").fill(`E2E ${Date.now()}`);
    await page.getByRole("button", { name: "Add skill set" }).click();
    await page.waitForTimeout(500);
    const setRows = page.getByTestId("skill-set-row");
    if ((await setRows.count()) > 0) {
      await setRows.first().getByRole("button", { name: "Delete" }).click();
    }
    guards.assertClean();
  });

  test("templates and AI wizard controls render", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Templates");
    await expect(page.getByRole("heading", { name: "Templates", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ensure default categories" })).toBeVisible();
    await page.getByRole("button", { name: "Ensure default categories" }).click();
    await expect(page.getByText("Default categories ready")).toBeVisible({ timeout: 5000 });

    await gotoNav(page, "AI Templates");
    await expect(page.getByRole("heading", { name: "AI Templates" })).toBeVisible();
    await expect(page.getByRole("button", { name: "AI wizard draft" })).toBeVisible();
    guards.assertClean();
  });

  test("budget and AI filter inheritance save", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Budget");
    await expect(page.getByRole("heading", { name: "Project Budget" })).toBeVisible();
    await expect(page.getByLabel("Min fixed budget")).toBeVisible();
    await page.getByLabel("Min fixed budget").fill("25");
    const bidSave = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Save budget filters" }).click();
    await bidSave;

    await gotoNav(page, "Keywords");
    await expect(page.getByRole("heading", { name: "Excluded Keywords" })).toBeVisible();
    await page.getByLabel("Excluded keywords").fill("spamword");
    const kwSave = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Save keywords" }).click();
    await kwSave;

    await gotoNav(page, "AI Bids");
    await expect(page.getByText("Inherit from bid filters", { exact: true })).toBeVisible({ timeout: 5000 });
    await page.getByText("minFixed", { exact: true }).click();
    const aiSave = page.waitForResponse(
      (r) => r.url().includes("/filters/ai") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Save AI filters" }).click();
    await aiSave;
    guards.assertClean();
  });

  test("pricing settings save round-trip", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Pricing");
    await expect(page.getByRole("heading", { name: /Bid Price/i })).toBeVisible();
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.waitForTimeout(400);
    await expect(page.getByText(/Budget tiers/i)).toBeVisible();
    guards.assertClean();
  });

  test("autobid settings and schedules CRUD", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Autobid");
    await expect(page.getByRole("heading", { name: "Autobidding" })).toBeVisible();
    await page.getByRole("button", { name: "Save autobid" }).click();
    await page.waitForTimeout(400);

    await page.getByPlaceholder("09:00").fill("10:30");
    await page.getByPlaceholder("UTC").fill("UTC");
    await page.getByRole("button", { name: "Add weekday schedule" }).click();
    await page.waitForTimeout(500);
    const del = page.getByRole("button", { name: "Delete" }).first();
    if (await del.isVisible()) await del.click();
    guards.assertClean();
  });

  test("activity month and Important/Other tabs", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Activity");
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
    await expect(page.getByLabel("Activity month")).toBeVisible();
    await page.getByRole("button", { name: "Important" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Other" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "All" }).click();
    guards.assertClean();
  });
});
