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
    await expect(page.getByRole("button", { name: "Connect Freelancer account" })).toBeHidden();
    await page.getByRole("button", { name: "Add Account" }).click();
    await expect(page.getByRole("button", { name: "Connect Freelancer account" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Connect Freelancer account" })).toBeHidden();
    guards.assertClean();
  });

  test("search projects filters, SSE status, and preview customize path", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Search Projects");
    await expect(page.getByRole("heading", { name: "Search Projects" })).toBeVisible();
    await expect(page.getByTestId("sse-status")).toContainText(/SSE:/);
    await expect(page.getByText("Filter Policies")).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply filters" })).toBeHidden();

    await page.getByRole("button", { name: "Show filters" }).click();
    const anySegment = page.locator('[data-scope="segment-group"] [data-part="item"]').filter({ hasText: "Any" });
    await expect(anySegment).toHaveAttribute("data-state", "checked");
    const indicatorBox = await page.locator('[data-scope="segment-group"] [data-part="indicator"]').evaluate((el) => ({
      width: el.getBoundingClientRect().width,
      bg: getComputedStyle(el).backgroundColor,
    }));
    expect(indicatorBox.width).toBeGreaterThan(20);
    await page.getByText("Would bid", { exact: true }).click();
    await page.getByText("Fixed Price", { exact: true }).click();
    await expect(page.getByText("2 active")).toBeVisible();
    await page.getByRole("button", { name: "Apply filters" }).click();
    await page.getByRole("button", { name: "Hide filters" }).click();
    await expect(page.getByRole("button", { name: "Apply filters" })).toBeHidden();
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
    await expect(page.getByText("Minimum matching skills")).toBeVisible();
    await expect(page.getByLabel("Minimum skills value")).toBeVisible();
    await expect(page.getByTestId("skill-row").first()).toBeVisible();
    await expect(page.getByLabel("Skill catalog search")).toBeHidden();
    await page.getByRole("button", { name: "Add Excluded Skill" }).click();
    await expect(page.getByLabel("Skill catalog search")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Skill catalog search")).toBeHidden();
    guards.assertClean();
  });

  test("skill sets CRUD", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Skill Sets");
    await expect(page.getByRole("heading", { name: "Skill Sets", exact: true })).toBeVisible();
    await expect(page.getByLabel("Skill set name")).toBeHidden();

    await page.getByRole("button", { name: "Add Skill Set" }).first().click();
    await expect(page.getByLabel("Skill set name")).toBeVisible();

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
      await expect(page.getByLabel("Skill set name")).toBeHidden();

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
    await expect(page.getByLabel("Template content")).toBeHidden();
    await page.getByRole("button", { name: "Add Template" }).click();
    await expect(page.getByLabel("Template content")).toBeVisible();
    const tplSkillRow = page.locator(".bp-skill-multi__row label").first();
    if (await tplSkillRow.isVisible().catch(() => false)) {
      await tplSkillRow.click();
      await expect(page.getByText("1 selected")).toBeVisible();
    }
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Template content")).toBeHidden();
    await expect(page.getByRole("button", { name: "Ensure defaults" })).toBeVisible();
    await page.getByRole("button", { name: "Ensure defaults" }).click();
    await expect(page.getByText("Default categories ready")).toBeVisible({ timeout: 5000 });

    await gotoNav(page, "AI Templates");
    await expect(page.getByRole("heading", { name: "AI Templates", exact: true })).toBeVisible();
    if ((await page.getByTestId("ai-template-row").count()) > 0) {
      // Each template is a row: content (with its wildcards as badges), portfolio, skills and actions, as on the reference page.
      for (const column of ["Content", "Portfolio", "Skills", "Actions"]) await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
      await expect(page.getByTestId("ai-template-row").first().getByText(/\d+ words/)).toBeVisible();
      await expect(page.getByTestId("ai-template-row").first().getByText(/\d+ of \d+ skills/)).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Generate draft" })).toBeHidden();
    await page.getByRole("button", { name: "Add AI Template" }).click();
    await expect(page.getByRole("button", { name: "Generate draft" })).toBeVisible();
    await page.getByRole("button", { name: "Write manually" }).click();
    const aiSkillRows = page.locator(".bp-skill-multi__row label");
    if ((await aiSkillRows.count()) >= 2) {
      await aiSkillRows.nth(0).click();
      await aiSkillRows.nth(1).click();
      await expect(page.getByText("2 selected")).toBeVisible();
      await expect(page.getByLabel("Filter skills")).not.toBeFocused();
    }
    await page.getByRole("button", { name: "Cancel" }).last().click();
    await expect(page.getByRole("button", { name: "Generate draft" })).toBeHidden();
    guards.assertClean();
  });

  test("freelancer profiles and AI project match pages render (without calling Freelancer)", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Freelancer Profiles");
    await expect(page.getByRole("heading", { name: "Freelancer Profiles", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh Profiles" })).toBeVisible();
    await expect(page.getByText(/only the synced sub-profiles/i)).toBeVisible();
    // Sub-profile rows exist only after a sync; the page must show either them or the empty state.
    await expect(page.getByTestId("profile-row").first().or(page.getByText("No sub-profiles synced"))).toBeVisible();

    await gotoNav(page, "AI Project Match");
    await expect(page.getByRole("heading", { name: "AI Project Match", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh Profiles" })).toBeVisible();
    await expect(page.getByText(/only the synced general profile and sub-profiles/i)).toBeVisible();
    await expect(page.locator('input[aria-label="AI project match"]')).toBeAttached();
    await expect(page.getByLabel("Profile description")).toBeHidden();
    const edit = page.getByRole("button", { name: "Edit Description" }).first();
    if (await edit.isVisible().catch(() => false)) {
      await edit.click();
      await expect(page.getByLabel("Profile description")).toBeVisible();
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByLabel("Profile description")).toBeHidden();
    } else {
      await expect(page.getByText("No profiles synced")).toBeVisible();
    }
    guards.assertClean();
  });

  test("users page (administrator) lists people and accounts without creating anything", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Users");
    await expect(page.getByRole("heading", { name: "Users", exact: true })).toBeVisible();
    // The settings rail offers it to an administrator.
    await expect(page.getByRole("link", { name: "Users", exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("user-row").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "All Freelancer accounts" }).or(page.getByText("All Freelancer accounts"))).toBeVisible();
    // The creation form stays hidden until "Add User" is pressed, and hides again on Cancel.
    await expect(page.getByTestId("add-user-form")).toBeHidden();
    await page.getByRole("button", { name: "Add User" }).click();
    await expect(page.getByTestId("add-user-form")).toBeVisible();
    await expect(page.getByLabel("Temporary password")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("add-user-form")).toBeHidden();
    // No token or password is ever rendered on the page.
    await expect(page.locator("body")).not.toContainText(/ciphertext|argon2/i);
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
    const paySwitch = page.locator('input[aria-label="Payment verified"]');
    const payRoot = page.locator('[data-scope="switch"]').filter({ has: paySwitch });
    const assertSwitchCentered = async (expectedChecked: boolean) => {
      await expect(async () => {
        const box = await payRoot.evaluate((root) => {
          const ctrl = root.querySelector('[data-part="control"]');
          const thumb = root.querySelector('[data-part="thumb"]');
          if (!ctrl || !thumb) return null;
          const c = ctrl.getBoundingClientRect();
          const t = thumb.getBoundingClientRect();
          const bg = getComputedStyle(ctrl).backgroundColor;
          return {
            cTop: c.top,
            cBottom: c.bottom,
            cLeft: c.left,
            cRight: c.right,
            tTop: t.top,
            tBottom: t.bottom,
            tLeft: t.left,
            tRight: t.right,
            bg,
          };
        });
        expect(box).not.toBeNull();
        const b = box!;
        const topGap = b.tTop - b.cTop;
        const bottomGap = b.cBottom - b.tBottom;
        expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(0.5);
        if (expectedChecked) {
          const rightGap = b.cRight - b.tRight;
          expect(Math.abs(rightGap - topGap)).toBeLessThanOrEqual(0.5);
        } else {
          const leftGap = b.tLeft - b.cLeft;
          expect(Math.abs(leftGap - topGap)).toBeLessThanOrEqual(0.5);
          const m = b.bg.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
          expect(m[0]).toBeGreaterThan(m[1] + 50);
          expect(m[0]).toBeGreaterThan(m[2] + 50);
        }
      }).toPass({ timeout: 2000 });
    };

    const payBefore = await paySwitch.isChecked();
    await assertSwitchCentered(payBefore);
    await page.getByText("Payment verified", { exact: true }).click();
    await expect(paySwitch).toHaveJSProperty("checked", !payBefore);
    await assertSwitchCentered(!payBefore);

    await page.getByText("3★", { exact: true }).click();
    await page.getByText("Last 12 months", { exact: true }).click();

    const minReviewsInput = page.getByLabel("Minimum projects");
    const origReviews = await minReviewsInput.inputValue();
    await minReviewsInput.fill("");
    await expect(minReviewsInput).toHaveValue("");
    await minReviewsInput.fill("4");
    await expect(minReviewsInput).toHaveValue("4");

    const blacklistInput = page.getByLabel("Blacklisted clients");
    await blacklistInput.fill("e2e_client_check");
    await blacklistInput.press("Enter");
    await expect(page.getByLabel("Remove e2e_client_check")).toBeVisible();

    const clientSave1 = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Submit" }).click();
    await clientSave1;

    // Restore original Client Filters state so repeated runs remain clean.
    await page.getByText("Payment verified", { exact: true }).click();
    await expect(paySwitch).toHaveJSProperty("checked", payBefore);
    await page.getByText("Off", { exact: true }).click();
    await page.getByText("Entire history", { exact: true }).click();
    await minReviewsInput.fill(origReviews || "0");
    await page.getByLabel("Remove e2e_client_check").click();
    const clientSave2 = page.waitForResponse(
      (r) => r.url().includes("/filters/bid") && r.request().method() === "PATCH" && r.ok(),
    );
    await page.getByRole("button", { name: "Submit" }).click();
    await clientSave2;

    await gotoNav(page, "Countries");
    await expect(page.getByRole("heading", { name: "Excluded Countries" })).toBeVisible();
    const firstCountry = page.locator('[data-scope="switch"] input').first();
    const firstCountryBefore = await firstCountry.isChecked();
    await page.locator('[data-scope="switch"] [data-part="label"]').first().click();
    await expect(firstCountry).toHaveJSProperty("checked", !firstCountryBefore);
    await page.locator('[data-scope="switch"] [data-part="label"]').first().click();
    await expect(firstCountry).toHaveJSProperty("checked", firstCountryBefore);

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
    await expect(page.getByLabel("Schedule start", { exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Add Schedule", exact: true }).first().click();
    await page.getByLabel("Schedule start", { exact: true }).selectOption("10");
    await page.getByLabel("Schedule start minute", { exact: true }).selectOption("30");
    await page.getByLabel("Timezone", { exact: true }).selectOption("UTC");
    const addSched = page.waitForResponse(
      (r) => r.url().includes("/autobid/schedules") && r.request().method() === "POST" && r.ok(),
    );
    await page.getByRole("button", { name: "Add schedule", exact: true }).click();
    await addSched;
    await expect(page.getByLabel("Schedule start", { exact: true })).toBeHidden();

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
