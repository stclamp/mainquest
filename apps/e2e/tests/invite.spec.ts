import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { WCAG_22_AA } from "./shared.js";

test("invites a person who joins and then gets removed", async ({ page, browser }, testInfo) => {
  await page.goto("/admin");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const url = await page.getByRole("textbox", { name: "Link" }).inputValue();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Create invitation" })).toBeFocused();

  // Both projects run against one server, so each brings its own person.
  const name = `Friend ${testInfo.project.name}`;
  const email = `friend-${testInfo.project.name}@example.com`;
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const friend = await guest.newPage();
  await friend.goto(url);
  await expect(friend.getByRole("heading", { name: "Invitation to MainQuest" })).toBeVisible();
  const { violations } = await new AxeBuilder({ page: friend }).withTags(WCAG_22_AA).analyze();
  expect(violations).toEqual([]);

  await friend.getByLabel("Name").fill(name);
  await friend.getByLabel("Email").fill(email);
  await friend.getByLabel("Password", { exact: true }).fill("a long enough password");
  await friend.getByRole("button", { name: "Create account" }).click();
  await expect(friend.getByRole("heading", { name: "My games" })).toBeVisible();

  await friend.goto(url);
  await expect(friend.getByRole("button", { name: "Sign out" })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: `Actions: ${name}` }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByLabel("Enter the user's email").fill(email);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: `Actions: ${name}` })).toHaveCount(0);

  await friend.goto("/stats");
  await expect(friend).toHaveURL(/\/login/);
  await guest.close();
});
