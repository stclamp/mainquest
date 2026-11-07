import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { WCAG_22_AA } from "./shared.js";

const SCREENS = [
  "/",
  "/search",
  "/diary",
  "/stats",
  "/connections",
  "/settings",
  "/admin",
  "/settings/profile",
  "/settings/devices",
  "/settings/people",
  "/settings/keys",
  "/no-such-screen",
];

for (const screen of SCREENS) {
  test(`${screen} meets WCAG 2.2 AA`, async ({ page }) => {
    await page.goto(screen);
    await expect(page.getByRole("main")).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

    expect(violations).toEqual([]);
  });
}
