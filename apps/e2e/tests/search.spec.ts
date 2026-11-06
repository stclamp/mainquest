import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { WCAG_22_AA } from "./shared.js";

const LONG_NAME = "A".repeat(80);

/** The catalog needs IGDB keys, which a test server doesn't have. */
async function fakeCatalog(page: Page) {
  await page.route("**/api/catalog/search*", (route) =>
    route.fulfill({
      json: {
        state: "ok",
        games: [
          { id: "new-1", name: "Hades", releaseYear: 2020, coverUrl: null, entry: null },
          { id: "new-2", name: LONG_NAME, releaseYear: null, coverUrl: null, entry: null },
        ],
      },
    }),
  );
  await page.route("**/api/library/set", (route) =>
    route.fulfill({
      json: {
        gameId: "new-1",
        status: "playing",
        rating: null,
        note: "",
        addedAt: "2026-11-06T10:00:00.000Z",
        updatedAt: "2026-11-06T10:00:00.000Z",
      },
    }),
  );
}

test.describe("list under the header field", () => {
  test.skip(({ isMobile }) => isMobile, "Phones search on the search screen.");

  test.beforeEach(async ({ page }) => {
    await fakeCatalog(page);
    await page.goto("/");
    await page.getByRole("combobox", { name: "Find or add a game" }).fill("hades");
    await expect(page.getByRole("row", { name: /2020/ })).toBeVisible();
  });

  test("meets WCAG 2.2 AA", async ({ page }) => {
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

    expect(violations).toEqual([]);
  });

  test("reaches the add button with Tab and comes back with Esc", async ({ page }) => {
    const add = page.getByRole("button", { name: "Hades: add to my games" });

    await page.keyboard.press("Tab");
    await expect(add).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(page.getByRole("radio", { name: "Playing" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(add).toBeFocused();
  });

  test("keeps the text and the focus after Esc", async ({ page }) => {
    const field = page.getByRole("combobox", { name: "Find or add a game" });

    await page.keyboard.press("Escape");

    await expect(page.getByRole("grid")).toBeHidden();
    await expect(field).toHaveValue("hades");
    await expect(field).toBeFocused();
  });

  test("goes to the results on Enter after a row was marked and the list closed", async ({
    page,
  }) => {
    await page.keyboard.press("ArrowDown");
    await page.mouse.click(5, 300);
    await page.getByRole("combobox", { name: "Find or add a game" }).click();
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/search\?q=hades$/);
  });

  test("keeps the list open while a game is being added", async ({ page }) => {
    await page.getByRole("button", { name: "Hades: add to my games" }).click();
    await page.getByRole("radio", { name: "Playing" }).click();
    await page.mouse.click(5, 300);

    await expect(page.getByRole("row", { name: /Playing/ })).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test("closes on a click outside", async ({ page }) => {
    await page.mouse.click(5, 300);

    await expect(page.getByRole("grid")).toBeHidden();
  });
});

test.describe("search screen", () => {
  test("meets WCAG 2.2 AA with results", async ({ page }) => {
    await fakeCatalog(page);
    await page.goto("/search?q=hades");
    await expect(page.getByRole("link", { name: "IGDB" })).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

    expect(violations).toEqual([]);
  });

  test("works on a phone from the field on the screen", async ({ page, isMobile }) => {
    test.skip(!isMobile, "Computers use the field in the header.");
    await fakeCatalog(page);
    await page.goto("/search");

    const field = page.getByRole("searchbox", { name: "Find or add a game" });
    await expect(field).toHaveCSS("font-size", "16px");
    await field.fill("hades");

    await expect(page.getByRole("link", { name: "Hades" })).toBeVisible();
    await expect(page).toHaveURL(/\?q=hades$/);
  });

  test("doesn't scroll sideways for the longest query", async ({ page }) => {
    await page.route("**/api/catalog/search*", (route) =>
      route.fulfill({ json: { state: "ok", games: [] } }),
    );
    await page.goto(`/search?q=${"w".repeat(100)}`);
    await expect(page.getByText(/Nothing found/)).toBeVisible();

    const fits = await page
      .locator("html")
      .evaluate((html: { scrollWidth: number; clientWidth: number }) => {
        return html.scrollWidth <= html.clientWidth;
      });
    expect(fits).toBe(true);
  });
});

test.describe("removing with the current status", () => {
  test.skip(({ isMobile }) => isMobile, "The panel is the same on a phone.");

  const entry = (note: string, rating: number | null = null) => ({
    gameId: "own-1",
    status: "want",
    rating,
    note,
    addedAt: "2026-11-06T10:00:00.000Z",
    updatedAt: "2026-11-06T10:00:00.000Z",
  });

  async function openPanel(page: Page, note: string) {
    const calls = { removed: 0 };
    await page.route("**/api/library?*", (route) =>
      route.fulfill({
        json: {
          items: [
            {
              gameId: "own-1",
              name: "Hades",
              releaseYear: 2020,
              coverUrl: null,
              status: "want",
              rating: null,
            },
            {
              gameId: "own-2",
              name: "Portal",
              releaseYear: 2007,
              coverUrl: null,
              status: "want",
              rating: null,
            },
          ],
          nextCursor: null,
        },
      }),
    );
    await page.route("**/api/library/counts", (route) =>
      route.fulfill({
        json: { all: 2, unsorted: 0, playing: 0, completed: 0, want: 2, dropped: 0 },
      }),
    );
    await page.route("**/api/library/entry*", (route) => route.fulfill({ json: entry(note) }));
    await page.route("**/api/library/set", (route) => route.fulfill({ json: entry(note) }));
    await page.route("**/api/library/remove", (route) => {
      calls.removed += 1;
      return route.fulfill({ json: {} });
    });
    await page.goto("/");
    await page.getByRole("link", { name: "Hades" }).hover();
    await page.getByRole("button", { name: "Hades: status and rating" }).click();
    return calls;
  }

  test("takes the space bar and moves focus to the screen", async ({ page }) => {
    const calls = await openPanel(page, "");

    await page.getByRole("radio", { name: "Want" }).focus();
    await page.keyboard.press("Space");

    await expect(page.getByRole("link", { name: "Hades" })).toBeHidden();
    expect(calls.removed).toBe(1);
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("takes a click on the label", async ({ page }) => {
    const calls = await openPanel(page, "");

    await page.getByText("Want", { exact: true }).last().click();

    await expect(page.getByRole("link", { name: "Hades" })).toBeHidden();
    expect(calls.removed).toBe(1);
  });

  test("ignores the second click of a double click", async ({ page }) => {
    const calls = await openPanel(page, "");

    await page.getByText("Playing", { exact: true }).last().dblclick();

    await expect(page.getByRole("link", { name: "Hades" })).toBeVisible();
    expect(calls.removed).toBe(0);
  });

  test("doesn't let a double click on the status open the game beneath", async ({ page }) => {
    const calls = await openPanel(page, "");

    const label = await page.getByText("Want", { exact: true }).last().boundingBox();
    const x = (label?.x ?? 0) + 10;
    const y = (label?.y ?? 0) + 10;
    await page.mouse.click(x, y);
    await page.waitForTimeout(150);
    await page.mouse.click(x, y, { clickCount: 2 });

    await expect(page.getByRole("link", { name: "Hades" })).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    expect(calls.removed).toBe(1);
  });

  test("doesn't press the window's button with a held space bar", async ({ page }) => {
    const calls = await openPanel(page, "Great ending");

    await page.getByRole("radio", { name: "Want" }).focus();
    await page.keyboard.down("Space");
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");

    await expect(page.getByRole("dialog", { name: /Remove/ })).toBeVisible();
    expect(calls.removed).toBe(0);
  });

  test("asks in a window above the panel when there is a note", async ({ page }) => {
    const calls = await openPanel(page, "Great ending");

    await page.getByText("Want", { exact: true }).last().click();
    const dialog = page.getByRole("dialog", { name: "Remove “Hades” from your games?" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(calls.removed).toBe(0);
    await expect(page.getByRole("radio", { name: "Want" })).toBeVisible();

    await page.getByText("Want", { exact: true }).last().click();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("link", { name: "Hades" })).toBeHidden();
    expect(calls.removed).toBe(1);
  });

  test("meets WCAG 2.2 AA with the window open", async ({ page }) => {
    await openPanel(page, "Great ending");
    await page.getByText("Want", { exact: true }).last().click();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();

    expect(violations).toEqual([]);
  });
});
