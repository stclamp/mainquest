import { expect, test, type Page } from "@playwright/test";
import { watchPolicyViolations } from "./shared.js";

const PICTURE = {
  // Smallest valid GIF, so that the picture really loads and isn't replaced by a fallback.
  body: Buffer.from("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==", "base64"),
  contentType: "image/gif",
};

const GAME = {
  id: "7",
  name: "Hades",
  releaseYear: 2020,
  coverUrl: "/api/images/covers/co1",
  genres: [],
  platforms: [],
  summary: "Defy the god of the dead.",
  igdbUrl: "https://www.igdb.com/games/hades",
  backgroundUrl: "/api/images/backgrounds/ar1",
  logoUrl: "/api/images/logos/lg1",
  fetchedAt: "2026-11-06T10:00:00.000Z",
};

/** Fonts and pictures load after the screen appears, and a refusal arrives only then. */
async function loadEverything(page: Page) {
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** The catalog needs IGDB keys, which a test server doesn't have. */
async function fakeGame(page: Page) {
  await page.route("**/api/images/**", (route) => route.fulfill(PICTURE));
  await page.route("**/api/catalog/game*", (route) => route.fulfill({ json: GAME }));
  await page.route("**/api/library/entry*", (route) => route.fulfill({ json: null }));
}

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
  test(`${screen} loads nothing the policy forbids`, async ({ page }) => {
    const violations = watchPolicyViolations(page);

    await page.goto(screen);
    await loadEverything(page);

    expect(violations).toEqual([]);
  });
}

test("the game page shows its pictures under the policy", async ({ page }) => {
  await fakeGame(page);
  const violations = watchPolicyViolations(page);

  await page.goto("/games/7");
  await loadEverything(page);

  const hero = page.locator('img[src="/api/images/backgrounds/ar1"]');
  await expect(hero).toHaveJSProperty("naturalWidth", 1);
  expect(violations).toEqual([]);
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const screen of ["/login", "/invite/not-a-token", "/reset/not-a-token"]) {
    test(`${screen} loads nothing the policy forbids`, async ({ page }) => {
      const violations = watchPolicyViolations(page);

      await page.goto(screen);
      await loadEverything(page);
      await expect(page.locator('img[alt=""]').first()).toBeVisible();

      expect(violations).toEqual([]);
    });
  }
});
