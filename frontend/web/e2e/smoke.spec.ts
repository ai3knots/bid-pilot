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
    await expect(page.getByRole("heading", { name: "My Bids" }).or(page.getByText("Connect a Freelancer account"))).toBeVisible();
    const logo = page.getByRole("img", { name: "BidPilot" }).first();
    await expect(logo).toBeVisible();
    expect(await logo.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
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
      // The drawer is named after the project; it holds the proposal and how the bid was made.
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByTestId("bid-section-proposal")).toBeVisible();
      await expect(page.getByTestId("bid-section-how")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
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

  test("bid price: order strip, default formula save with live example, cards present", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Pricing");
    await expect(page.getByRole("heading", { name: "Bid Price", exact: true })).toBeVisible();
    await expect(page.getByTestId("price-order")).toContainText("Skill price");
    await expect(page.getByTestId("price-order")).toContainText("Category price");
    await expect(page.getByTestId("price-order")).toContainText("Fixed price");
    await expect(page.getByTestId("price-order")).toContainText("Default formula");

    const lower = page.getByLabel("Lower percentage").first();
    const higher = page.getByLabel("Higher percentage").first();
    await expect(lower).toBeVisible();
    const before = { lower: await lower.inputValue(), higher: await higher.inputValue() };
    await lower.fill("80");
    await higher.fill("120");
    await expect(page.getByTestId("formula-example")).toContainText("$240 – $360"); // midpoint 300 of a $100–$500 project
    const saveWait = page.waitForResponse((r) => /\/pricing$/.test(r.url()) && r.request().method() === "PUT" && r.ok());
    await page.getByTestId("formula-card").getByRole("button", { name: "Save", exact: true }).click();
    await saveWait;

    await lower.fill(before.lower); // leave the account as it was found
    await higher.fill(before.higher);
    const restore = page.waitForResponse((r) => /\/pricing$/.test(r.url()) && r.request().method() === "PUT" && r.ok());
    await page.getByTestId("formula-card").getByRole("button", { name: "Save", exact: true }).click();
    await restore;

    await expect(page.getByTestId("scoped-price-rules")).toBeVisible();
    await expect(page.getByTestId("fixed-prices")).toBeVisible();
    guards.assertClean();
  });

  test("skill and category prices: a target gets the same price grid, saved as you leave each field", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Pricing");
    const card = page.getByTestId("scoped-price-rules");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("scoped-rule-form")).toBeHidden();
    const savedPut = () => page.waitForResponse((r) => r.url().includes("/pricing/scoped-rules") && r.request().method() === "PUT" && r.ok());

    await card.getByRole("button", { name: "Add skill, skill set or category" }).click();
    const form = page.getByTestId("scoped-rule-form");
    await expect(form).toBeVisible();
    await form.getByRole("combobox", { name: "Skill" }).click();
    const option = page.getByRole("listbox").getByRole("option").filter({ hasNot: page.locator("[data-disabled]") }).first();
    const name = (await option.innerText()).split("\n")[0]!.trim();
    await option.click();
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await expect(form).toBeHidden();

    const target = card.getByTestId("scoped-target").filter({ hasText: name }).first();
    await expect(target).toBeVisible();
    await expect(target.getByTestId("tier-grid")).toBeVisible();

    // A price typed into the grid saves when the field is left; a preset fills a tier; removing the skill removes its prices.
    const cell = target.getByRole("spinbutton").first();
    await cell.fill("9999");
    const typed = savedPut();
    await cell.press("Enter");
    await typed;
    await expect(page.getByTestId("scoped-prices-status")).toContainText("All changes saved");
    await expect(target).toContainText(/\d+ prices?/);

    const preset = savedPut();
    await target.getByRole("button", { name: /set every price to the average/ }).first().click();
    await preset;

    const removed = savedPut();
    await target.getByRole("button", { name: /^Remove .* and its prices$/ }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await removed;
    await expect(card.getByTestId("scoped-target").filter({ hasText: name })).toHaveCount(0);
    guards.assertClean();
  });

  test("fixed prices: tier grid saves a price when you leave the field, presets and currency tabs work, own ranges add, edit and remove", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Pricing");
    const card = page.getByTestId("fixed-prices");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("tier-grid")).toBeVisible();
    await expect(page.getByTestId("fixed-price-form")).toBeHidden();
    const savedPut = () => page.waitForResponse((r) => /\/pricing\/(price-rules|currency-price-rules)$/.test(r.url()) && r.request().method() === "PUT" && r.ok());

    // A price typed into a tier saves as soon as the field is left (Enter leaves it); clearing it removes the price.
    const cell = card.getByTestId("tier-card").first().getByRole("spinbutton").first();
    const before = await cell.inputValue();
    await cell.fill("7777");
    const saved = savedPut();
    await cell.press("Enter");
    await saved;
    await expect(page.getByTestId("fixed-prices-status")).toContainText("All changes saved");
    await expect(cell).toHaveValue("7777");
    await cell.fill(before);
    const restored = savedPut();
    await cell.press("Enter");
    await restored;

    // The currency tabs narrow every tier to one input, and the hourly tab shows the hourly tiers.
    await card.getByRole("radio", { name: "USD", exact: true }).check({ force: true });
    await expect(card.getByTestId("tier-card").first().getByRole("spinbutton")).toHaveCount(1);
    await card.getByRole("radio", { name: "Hourly projects" }).check({ force: true });
    await expect(card.getByTestId("tier-card").first()).toBeVisible();
    await card.getByRole("radio", { name: "Fixed price projects" }).check({ force: true });
    await card.getByRole("radio", { name: "All currencies" }).check({ force: true });

    // Your own ranges: hidden form, add, edit, remove.
    await card.getByRole("button", { name: "Add range" }).click();
    const form = page.getByTestId("fixed-price-form");
    await form.getByLabel("Budget from", { exact: true }).fill("123450");
    await form.getByLabel("Budget to", { exact: true }).fill("123460");
    await form.getByLabel("Bid price", { exact: true }).fill("123455");
    const added = savedPut();
    await form.getByRole("button", { name: "Save range" }).click();
    await added;
    await expect(form).toBeHidden();
    const row = card.getByTestId("fixed-price-row").filter({ hasText: "$123,450 – $123,460" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("$123,455");

    await row.getByRole("button", { name: /^Edit / }).click();
    await row.getByLabel(/bid price$/).fill("123456");
    const edited = savedPut();
    await row.getByRole("button", { name: /^Save / }).click();
    await edited;
    await expect(row).toContainText("$123,456");

    await row.getByRole("button", { name: /^Remove / }).click();
    const removed = savedPut();
    await page.getByRole("button", { name: "Remove price", exact: true }).click();
    await removed;
    await expect(row).toHaveCount(0);
    guards.assertClean();
  });

  test("sealed bids setting: warning shown, one switch, saves and restores", async ({ page }) => {
    const guards = attachErrorGuards(page);
    await gotoNav(page, "Sealed Bids");
    await expect(page.getByRole("heading", { name: "Sealed Bids", exact: true })).toBeVisible();
    const warning = page.getByTestId("sealed-bids-warning");
    await expect(warning).toContainText("ATTENTION!");
    await expect(warning).toContainText("BidPilot cannot check your sealed bids status");
    await expect(warning).toContainText("BidPilot is not responsible for any warning from Freelancer");
    await expect(page.getByText("Do you have unlimited sealed bids?", { exact: true })).toBeVisible();

    const toggle = page.locator('input[aria-label="Do you have unlimited sealed bids?"]');
    const label = page.locator('[data-scope="switch"] [data-part="label"]');
    const before = await toggle.isChecked();
    await expect(label).toHaveText(before ? "Yes, I have" : "No, I don't");
    await label.click();
    await expect(toggle).toHaveJSProperty("checked", !before);
    await expect(label).toHaveText(before ? "No, I don't" : "Yes, I have");
    const saved = page.waitForResponse((r) => r.url().includes("/bids/settings") && r.request().method() === "PUT" && r.ok());
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await saved;

    await label.click(); // put it back, so the account is left as it was found
    const restored = page.waitForResponse((r) => r.url().includes("/bids/settings") && r.request().method() === "PUT" && r.ok());
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await restored;
    await expect(toggle).toHaveJSProperty("checked", before);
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
