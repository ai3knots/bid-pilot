import { expect, test as setup } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const authFile = path.join(path.dirname(fileURLToPath(import.meta.url)), ".auth/user.json");

setup("authenticate", async ({ page }) => {
  const email = process.env.E2E_EMAIL ?? process.env.ADMIN_EMAIL;
  const password = process.env.E2E_PASSWORD ?? process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error("Set E2E_EMAIL/E2E_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD (e.g. via backend/.env.local) for Playwright auth setup.");
  }

  fs.mkdirSync(path.dirname(authFile), { recursive: true });

  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  // 2FA challenge would need a code; smoke expects 2FA off for the admin used in local E2E.
  await expect(page.getByRole("heading", { name: "My Bids" }).or(page.getByText("Connect a Freelancer account"))).toBeVisible({ timeout: 20_000 });
  await page.context().storageState({ path: authFile });
});
