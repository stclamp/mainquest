import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN, WCAG_22_AA } from "./shared.js";

test.use({ storageState: { cookies: [], origins: [] } });

test("sign-in meets WCAG 2.2 AA", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("main")).toBeVisible();

  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

  expect(violations).toEqual([]);
});

test("signs in, returns to the page and signs out", async ({ page }, testInfo) => {
  await page.goto("/stats");
  await expect(page).toHaveURL(/\/login\?next=/);

  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Statistics" })).toBeVisible();
  await expect(page).toHaveURL(/\/stats$/);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Statistics" })).toBeVisible();

  const menu = testInfo.project.name === "phone" ? "navigation" : "banner";
  await page.getByRole(menu).getByRole("button", { name: "Account" }).last().click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  await page.goto("/stats");
  await expect(page).toHaveURL(/\/login/);
});

test("refuses a wrong password with a message under the field", async ({ page }) => {
  await page.goto("/login");

  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password", { exact: true }).fill("wrong password");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Wrong email or password.")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
});
