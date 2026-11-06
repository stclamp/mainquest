import { AxeBuilder } from "@axe-core/playwright";
import { expect, test as setup } from "@playwright/test";
import { ADMIN, SIGNED_IN, WCAG_22_AA, watchPolicyViolations } from "./shared.js";

// The server starts empty and only one person can ever go through this, so it runs
// once ahead of the other tests, which reuse the session it leaves behind.
setup("creates the first account", async ({ page }) => {
  const policyViolations = watchPolicyViolations(page);
  await page.goto("/stats");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("main")).toBeVisible();

  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(violations).toEqual([]);

  await page.getByLabel("Name").fill(ADMIN.name);
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText("Step 3 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();

  await expect(page.getByRole("heading", { name: "My games" })).toBeVisible();
  expect(policyViolations).toEqual([]);
  await page.context().storageState({ path: SIGNED_IN });
});
