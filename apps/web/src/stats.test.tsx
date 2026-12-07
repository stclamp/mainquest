import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi, NO_STATS } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import i18n from "i18next";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const game = (gameId: string, name: string) => ({ gameId, name, coverUrl: null });

const OVERVIEW = {
  totals: { minutes: 4318 * 60, games: 812, completed: 96 },
  collection: [
    { status: "completed", count: 96 },
    { status: "playing", count: 4 },
    { status: "unsorted", count: 712 },
  ],
  years: [
    {
      year: 2026,
      minutes: 483 * 60,
      completed: 10,
      games: Array.from({ length: 8 }, (_, index) =>
        game(`g${String(index)}`, `Game ${String(index)}`),
      ),
      platinums: 2,
    },
    { year: 2025, minutes: null, completed: 1, games: [game("w3", "The Witcher 3")], platinums: 0 },
    { year: 2019, minutes: null, completed: 0, games: [], platinums: 1 },
  ],
  topGames: [
    { game: game("elden", "Elden Ring"), minutes: 212 * 60 },
    { game: game("rdr", "Red Dead Redemption 2"), minutes: 40 },
  ],
  genres: [
    { genre: "role-playing-rpg", minutes: 1790 * 60, share: 60 },
    { genre: null, minutes: 1200 * 60, share: 40 },
  ],
  platforms: [
    { platform: "ps5", name: "PlayStation 5", minutes: 300 * 60, share: 50 },
    { platform: "win", name: "PC (Microsoft Windows)", minutes: 200 * 60, share: 33 },
    { platform: null, name: null, minutes: 100 * 60, share: 17 },
  ],
  hoursSince: { day: "2026-03-14", providers: ["psn", "steam"], notedBefore: true },
  failed: [],
};

async function open(path: string, prepare: (api: Api) => void = () => undefined) {
  const api: Api = createFakeApi({ user: ADMIN });
  prepare(api);
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("main");
  return { api, router, user: userEvent.setup() };
}

const withStats = (overview: object) => (api: Api) => {
  api.stats.overview.mockResolvedValue(overview);
};

beforeEach(async () => {
  await setLanguage("en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("statistics for all time", () => {
  it("says the totals in a sentence and where the hours come from", async () => {
    await open("/stats", withStats(OVERVIEW));

    const phrase = await screen.findByText(/hours in/u);
    expect(phrase.textContent).toBe("4,318 hours in 812 games, 96 completed.");
    expect(
      screen.getByText(
        "Hours are what Steam and PlayStation report. For games without an import, the sum of your notes.",
      ),
    ).toBeTruthy();
  });

  it("links each status of the collection to its filter, leaving out empty ones", async () => {
    await open("/stats", withStats(OVERVIEW));

    const collection = await screen.findByRole("region", { name: "Collection" });
    expect(
      within(collection).getByRole("img", {
        name: "Games by status: Completed 96, Playing 4, Unsorted 712",
      }),
    ).toBeTruthy();
    const links = within(collection).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Completed96",
      "Playing4",
      "Unsorted712",
    ]);
    expect(links[0]?.getAttribute("href")).toBe("/?status=completed");
  });

  it("tables the years, with no data for hours before the first snapshot", async () => {
    await open("/stats", withStats(OVERVIEW));

    const years = await screen.findByRole("region", { name: "By year" });
    const table = within(years).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    const [latest, before, trophiesOnly] = rows.map((row) => within(row));
    if (!latest || !before || !trophiesOnly) throw new Error("Three years expected");
    expect(rows.map((row) => within(row).getByRole("rowheader").textContent)).toEqual([
      "2026",
      "2025",
      "2019",
    ]);
    expect(latest.getByText("483 h")).toBeTruthy();
    expect(latest.getByText("2 more")).toBeTruthy();
    expect(before.getByText("no data")).toBeTruthy();
    expect(trophiesOnly.getByText("1")).toBeTruthy();
    expect(latest.getByRole("link", { name: "2026" }).getAttribute("href")).toBe("/stats/2026");
    expect(
      within(years).getByText(
        "Steam and PlayStation count hours by day since March 14, 2026. Before that, from your diary notes.",
      ),
    ).toBeTruthy();

    const tabs = screen.getByRole("navigation", { name: "Period" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["All time", "2026", "2025", "2019"]);
    expect(within(tabs).getByRole("link", { name: "All time" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("names one service alone, and the notes when nothing is connected", async () => {
    await open(
      "/stats",
      withStats({
        ...OVERVIEW,
        hoursSince: { day: "2026-03-14", providers: ["steam"], notedBefore: false },
      }),
    );
    expect(await screen.findByText("Steam counts hours by day since March 14, 2026.")).toBeTruthy();
    expect(screen.getByText(/^Hours are what Steam reports\./u)).toBeTruthy();
  });

  it("says hours come from notes without a connection", async () => {
    await open(
      "/stats",
      withStats({
        ...OVERVIEW,
        hoursSince: { day: null, providers: [], notedBefore: false },
      }),
    );
    expect(await screen.findByText("Hours come from your diary notes.")).toBeTruthy();
    expect(
      screen.getByText("Hours of games without an import are the sum of your notes."),
    ).toBeTruthy();
  });

  it("ranks games by hours and shares hours out by genre and platform", async () => {
    await open("/stats", withStats(OVERVIEW));

    const top = await screen.findByRole("region", { name: "Most hours" });
    const elden = within(top).getByRole("link", { name: "Elden Ring" });
    expect(elden.getAttribute("href")).toBe("/games/elden");
    expect(within(top).getByText("212 h")).toBeTruthy();
    expect(within(top).getByText("40 min")).toBeTruthy();

    const genres = screen.getByRole("region", { name: "Genres" });
    expect(within(genres).getByText("Role-playing")).toBeTruthy();
    expect(within(genres).getByText("Other")).toBeTruthy();
    expect(within(genres).getByText("60%")).toBeTruthy();

    const platforms = screen.getByRole("region", { name: "Platforms" });
    expect(
      within(platforms)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["PlayStation 5300 h50%", "PC200 h33%", "No platform100 h17%"]);
  });

  it("writes Russian numbers and word forms", async () => {
    await setLanguage("ru");
    await open(
      "/stats",
      withStats({ ...OVERVIEW, totals: { minutes: 483 * 60, games: 21, completed: 8 } }),
    );

    const phrase = await screen.findByText(
      (_, node) => node?.tagName === "P" && node.textContent.startsWith("483"),
    );
    expect(phrase.textContent).toBe(
      [
        "483",
        i18n.t("stats.hoursIn", { count: 483 }),
        "21",
        i18n.t("stats.gamesCompleted", { count: 21 }),
        "8",
        i18n.t("stats.completedEnd"),
      ].join(""),
    );
    await setLanguage("en");
  });

  it("groups thousands in Russian", async () => {
    await setLanguage("ru");
    await open("/stats", withStats(OVERVIEW));

    const phrase = await screen.findByText(
      (_, node) => node?.tagName === "P" && /^4\s318/u.test(node.textContent),
    );
    expect(phrase.textContent.replace(/\s/gu, " ")).toBe(
      [
        "4 318",
        i18n.t("stats.hoursIn", { count: 4318 }),
        "812",
        i18n.t("stats.gamesCompleted", { count: 812 }),
        "96",
        i18n.t("stats.completedEnd"),
      ].join(""),
    );
    await setLanguage("en");
  });

  it("writes minutes rather than zero hours under an hour", async () => {
    await open(
      "/stats",
      withStats({ ...OVERVIEW, totals: { minutes: 25, games: 1, completed: 0 } }),
    );

    const phrase = await screen.findByText(/minutes in/u);
    expect(phrase.textContent).toBe("25 minutes in 1 game, 0 completed.");
  });

  it("leaves out hours, ranks and shares for a game without hours", async () => {
    await open(
      "/stats",
      withStats({
        ...NO_STATS,
        totals: { minutes: 0, games: 1, completed: 0 },
        collection: [{ status: "want", count: 1 }],
      }),
    );

    const phrase = await screen.findByText(/game,/u);
    expect(phrase.textContent).toBe("1 game, 0 completed.");
    expect(screen.queryByRole("region", { name: "Most hours" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Genres" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Period" })).toBeNull();
  });

  it("offers to connect a library to someone with no games, with no tabs", async () => {
    await open("/stats");

    expect(
      await screen.findByText(
        "Hours, genres and platforms will appear once there are games in your collection.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Connect Steam or PlayStation" }).getAttribute("href"),
    ).toBe("/connections");
    expect(screen.getByRole("link", { name: "find your first game" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Period" })).toBeNull();
  });

  it("keeps the other blocks when one fails, and tries again", async () => {
    const { api, user } = await open(
      "/stats",
      withStats({ ...OVERVIEW, years: null, failed: ["years"] }),
    );

    const years = await screen.findByRole("region", { name: "By year" });
    expect(within(years).getByText("The years did not load")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Collection" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Most hours" })).toBeTruthy();

    api.stats.overview.mockResolvedValue(OVERVIEW);
    await user.click(within(years).getByRole("button", { name: "Try again" }));
    expect(await within(years).findByRole("table")).toBeTruthy();
  });

  it("offers to try again when nothing loads, keeping the heading", async () => {
    const { api, user } = await open("/stats", (fake) => {
      fake.stats.overview.mockRejectedValue(new Error("down"));
    });

    expect(await screen.findByText("Could not load the statistics")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Statistics" })).toBeTruthy();
    api.stats.overview.mockResolvedValue(OVERVIEW);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/hours in/u)).toBeTruthy();
  });

  it("opens a year by its address and turns away one that is not a year", async () => {
    await open("/stats/abc");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });
});
