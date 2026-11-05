import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENS = [
  "/",
  "/search",
  "/diary",
  "/stats",
  "/connections",
  "/settings",
  "/admin",
  "/no-such-screen",
];

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const screen of SCREENS) {
  test(`${screen} meets WCAG 2.2 AA`, async ({ page }) => {
    await page.goto(screen);
    await expect(page.getByRole("main")).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

    expect(violations).toEqual([]);
  });
}
