import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi, NO_STATS, NO_YEAR } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import i18n from "i18next";
import { ru } from "./locales/ru.js";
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
      screen.getByRole("link", { name: "Connect Steam, PlayStation or Xbox" }).getAttribute("href"),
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

const months = (fill: Record<number, object>) =>
  Array.from({ length: 12 }, (_, index) => ({
    minutes: 0,
    game: null,
    runs: [],
    ...fill[index],
  }));

const run = (id: string, name: string, date: string, result = "completed") => ({
  game: game(id, name),
  date,
  result,
});

const topOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    game: game(`t${String(index)}`, `Top ${String(index + 1)}`),
    minutes: (100 - index) * 60,
  }));

const YEAR = {
  ...NO_YEAR,
  year: 2025,
  hero: {
    game: game("rdr", "Red Dead Redemption 2"),
    backgroundUrl: "/api/images/backgrounds/rdr",
    minutes: 92 * 60,
  },
  totals: { minutes: 483 * 60, games: 21, completed: 8, platinums: 1, earned: 603 },
  months: months({
    0: {
      minutes: 14 * 60,
      game: game("disco", "Disco Elysium"),
      runs: [run("disco", "Disco Elysium", "2025-01-11")],
    },
    3: {
      minutes: 71 * 60,
      game: game("elden", "Elden Ring"),
      runs: [
        run("elden", "Elden Ring", "2025-04-12"),
        run("a", "A", "2025-04-13"),
        run("b", "B", "2025-04-14"),
        run("c", "C", "2025-04-15"),
        run("d", "D", "2025-04-16"),
      ],
    },
    8: {
      minutes: 28 * 60,
      game: game("w3", "The Witcher 3"),
      runs: [run("w3", "The Witcher 3", "2025-09-20", "dropped")],
    },
  }),
  topGames: [{ game: game("rdr", "Red Dead Redemption 2"), minutes: 92 * 60 }, ...topOf(20)],
  platforms: [{ platform: "win", name: "PC (Microsoft Windows)", minutes: 483 * 60, share: 100 }],
  genres: [
    { genre: "role-playing-rpg", minutes: 300 * 60, share: 62 },
    { genre: null, minutes: 183 * 60, share: 38 },
  ],
  achievements: {
    highlights: [{ game: game("hades", "Hades"), kind: "platinum", date: "2025-05-24" }],
    trophies: 214,
    steam: 389,
  },
  years: [2026, 2025, 2019],
  hoursSince: { day: "2025-03-14", providers: ["steam"], notedBefore: true },
};

/** A Russian string by key, including plural forms English doesn't have. */
const ruText = (key: string) => {
  const text = (ru.stats as unknown as Record<string, unknown>)[key];
  return typeof text === "string" ? text : "";
};
/** A string with its values put in, as i18next would. */
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/gu, (_, key: string) => values[key] ?? "");

const withYear = (year: object) => (api: Api) => {
  api.stats.year.mockResolvedValue(year);
};

describe("a year", () => {
  it("frames the year with its game, its line and the game with the most time", async () => {
    const { api } = await open("/stats/2025", withYear(YEAR));

    expect(await screen.findByText("483 hours in 21 games, 8 completed")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Year in review 2025");
    const aside = screen.getByRole("link", { name: /Most time/u });
    expect(aside.textContent).toContain("Red Dead Redemption 2 · 92 h");
    expect(aside.getAttribute("href")).toBe("/games/rdr");
    expect(document.title).toBe("2025 in review — MainQuest");
    expect(api.stats.year).toHaveBeenCalledWith({ year: 2025, language: "en" });

    const tabs = screen.getByRole("navigation", { name: "Period" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["All time", "2026", "2025", "2019"]);
    expect(within(tabs).getByRole("link", { name: "2025" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("starts with a plain heading when there is no frame", async () => {
    await open("/stats/2025", withYear({ ...YEAR, hero: null }));
    expect(await screen.findByRole("heading", { level: 1, name: "2025 in review" })).toBeTruthy();
  });

  it("reads the months out as one picture and puts what ended under its month", async () => {
    await open("/stats/2025", withYear(YEAR));

    const section = await screen.findByRole("region", { name: "Year by month" });
    expect(
      within(section).getByRole("img", {
        name: "Hours by month in 2025: January 14, February 0, March 0, April 71, May 0, June 0, July 0, August 0, September 28, October 0, November 0, December 0",
      }),
    ).toBeTruthy();
    const elden = within(section).getByRole("link", { name: "Elden Ring: completed April 12" });
    expect(elden.textContent).toBe("Apr 12");
    const witcher = within(section).getByRole("link", {
      name: "The Witcher 3: dropped September 20",
    });
    expect(witcher.textContent).toBe("Sep 20 · dropped");
    expect(within(section).queryByRole("link", { name: /^C:/u })).toBeNull();
    const more = within(section).getByRole("link", { name: "2 more" });
    expect(more.getAttribute("href")).toBe("/diary?view=calendar&month=2025-04");
    expect(
      within(section).getByText(
        "Steam counts hours by day since March 14, 2025. Before that, from your diary notes.",
      ),
    ).toBeTruthy();
  });

  it("shows the rest of the games right after the button, which keeps focus", async () => {
    const { user } = await open("/stats/2025", withYear(YEAR));

    const top = await screen.findByRole("region", { name: "Most hours" });
    expect(within(top).getAllByRole("listitem")).toHaveLength(6);
    const button = within(top).getByRole("button", { name: "Show all 21" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(button);
    const lists = within(top).getAllByRole("list");
    expect(lists).toHaveLength(2);
    expect(lists[1]?.getAttribute("start")).toBe("7");
    expect(within(top).getAllByRole("listitem")).toHaveLength(21);
  });

  it("has no button for six games", async () => {
    await open("/stats/2025", withYear({ ...YEAR, topGames: topOf(6) }));
    const top = await screen.findByRole("region", { name: "Most hours" });
    expect(within(top).queryByRole("button")).toBeNull();
  });

  it("lists platinums with their day and counts what was earned", async () => {
    await open("/stats/2025", withYear(YEAR));

    const trophies = await screen.findByRole("region", { name: "Trophies and achievements" });
    expect(within(trophies).getByRole("link", { name: /Hades/u }).textContent).toBe(
      "Hadesplatinum, May 24",
    );
    expect(
      within(trophies).getByText("214 PlayStation trophies and 389 Steam achievements this year."),
    ).toBeTruthy();
  });

  it("says what was completed in a year without hours", async () => {
    await open(
      "/stats/2025",
      withYear({
        ...YEAR,
        totals: { minutes: 0, games: 0, completed: 5, platinums: 1, earned: 30 },
        months: months({ 5: { runs: [run("elden", "Elden Ring", "2025-06-01")] } }),
        topGames: [],
        platforms: [],
        genres: [],
        hoursSince: { day: "2026-03-14", providers: ["steam", "psn"], notedBefore: false },
      }),
    );

    expect(await screen.findByText("5 completed, 1 platinum")).toBeTruthy();
    const section = screen.getByRole("region", { name: "Year by month" });
    expect(within(section).queryByRole("img")).toBeNull();
    expect(within(section).getByText("what was completed")).toBeTruthy();
    expect(
      within(section).getByText(
        "No hours for 2025: Steam and PlayStation were connected on March 14, 2026 and don't give the past.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Most hours" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Genres" })).toBeNull();
  });

  it("says hours come from notes in a year before the first snapshot that has notes", async () => {
    await open(
      "/stats/2025",
      withYear({
        ...YEAR,
        hoursSince: { day: "2026-03-14", providers: ["steam"], notedBefore: true },
      }),
    );
    const section = await screen.findByRole("region", { name: "Year by month" });
    expect(within(section).getByText("Hours come from your diary notes.")).toBeTruthy();
  });

  it("puts platinums under the months of a year with only trophies", async () => {
    await open(
      "/stats/2019",
      withYear({
        ...NO_YEAR,
        year: 2019,
        hero: { game: game("gta", "GTA V"), backgroundUrl: "/bg", minutes: null },
        totals: { minutes: 0, games: 0, completed: 0, platinums: 3, earned: 214 },
        achievements: {
          highlights: [
            { game: game("gta", "GTA V"), kind: "platinum", date: "2019-05-02" },
            { game: game("celeste", "Celeste"), kind: "complete", date: "2019-08-09" },
          ],
          trophies: 214,
          steam: 0,
        },
        years: [2019],
      }),
    );

    expect(await screen.findByText("3 platinums, 214 trophies")).toBeTruthy();
    // On a phone the columns hide their covers, and this row shows them instead.
    const strip = screen.getByRole("region", { name: "Platinums and full sets" });
    expect(within(strip).getAllByRole("link")).toHaveLength(2);
    const section = screen.getByRole("region", { name: "Year by month" });
    expect(within(section).getByRole("link", { name: "GTA V: platinum May 2" }).textContent).toBe(
      "May 2 · platinum",
    );
    expect(
      within(section).getByRole("link", { name: "Celeste: all achievements August 9" }).textContent,
    ).toBe("Aug 9 · all achievements");
  });

  it("says a year without data has none, keeping the tabs", async () => {
    await open("/stats/1990", withYear({ ...NO_YEAR, year: 1990, years: [2026] }));

    const empty = await screen.findByText("No data for 1990.");
    const link = within(empty.parentElement ?? document.body).getByRole("link", {
      name: "All time",
    });
    expect(link.getAttribute("href")).toBe("/stats");
    expect(screen.getByRole("navigation", { name: "Period" })).toBeTruthy();
  });

  it("keeps the other blocks when one fails, and tries again", async () => {
    const { api, user } = await open(
      "/stats/2025",
      withYear({ ...YEAR, achievements: null, failed: ["achievements"] }),
    );

    expect(await screen.findByText("Trophies and achievements did not load")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Most hours" })).toBeTruthy();
    api.stats.year.mockResolvedValue(YEAR);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/389 Steam achievements/u)).toBeTruthy();
  });

  it("offers to try again when nothing loads", async () => {
    await open("/stats/2025", (api) => {
      api.stats.year.mockRejectedValue(new Error("down"));
    });
    expect(await screen.findByText("Could not load the statistics")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2025 in review" })).toBeTruthy();
  });

  it("writes Russian word forms and months", async () => {
    await setLanguage("ru");
    await open("/stats/2025", withYear(YEAR));

    // Explicit plural forms: 483 takes "few", 21 takes "one".
    const line = [
      fill(ruText("lineInGames_one"), {
        value: "21",
        hours: fill(ruText("lineHours_few"), { value: "483" }),
      }),
      fill(ruText("lineToEnd"), { value: "8" }),
    ].join(", ");
    expect(await screen.findByText(line)).toBeTruthy();
    const april = new Date(Date.UTC(2025, 3, 12));
    const short = new Intl.DateTimeFormat("ru", { month: "short", timeZone: "UTC" })
      .format(april)
      .slice(0, 3);
    const long = new Intl.DateTimeFormat("ru", {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(april);
    const section = screen.getByRole("region", { name: i18n.t("stats.months") });
    const elden = within(section).getByRole("link", {
      name: i18n.t("stats.runCompleted", { name: "Elden Ring", date: long }),
    });
    expect(elden.textContent).toBe(`12 ${short}`);
    expect(within(section).getByText(short)).toBeTruthy();
    await setLanguage("en");
  });

  it("writes the Russian line of a year without hours", async () => {
    await setLanguage("ru");
    await open(
      "/stats/2025",
      withYear({
        ...YEAR,
        totals: { minutes: 0, games: 0, completed: 5, platinums: 1, earned: 0 },
        months: months({ 5: { runs: [run("elden", "Elden Ring", "2025-06-01")] } }),
        topGames: [],
      }),
    );

    const line = [
      fill(ruText("lineCompleted_many"), { value: "5" }),
      fill(ruText("linePlatinums_one"), { value: "1" }),
    ].join(", ");
    expect(await screen.findByText(line)).toBeTruthy();
    await setLanguage("en");
  });
});

describe("the menu", () => {
  const menus = () => screen.getAllByRole("navigation", { name: "Main menu" });
  const headerStats = () =>
    within(screen.getAllByRole("navigation", { name: "Main menu" })[0] ?? document.body).getByRole(
      "link",
      { name: "Statistics" },
    );
  const statsLinks = () =>
    menus().map((nav) => within(nav).getByRole("link", { name: "Statistics" }));

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens the current year from the header and the bottom bar", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00Z") });
    const { router, user } = await open("/", withYear({ ...YEAR, year: 2026, years: [2026] }));

    expect(statsLinks().map((link) => link.getAttribute("href"))).toEqual([
      "/stats/2026",
      "/stats/2026",
    ]);
    await user.click(headerStats());
    expect(await screen.findByText("483 hours in 21 games, 8 completed")).toBeTruthy();
    expect(router.history.location.pathname).toBe("/stats/2026");
  });

  it("falls back to all time when the current year is empty, and Back skips it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T12:00:00Z") });
    const { router, user } = await open("/", (api) => {
      withStats(OVERVIEW)(api);
      withYear({ ...NO_YEAR, year: 2027, years: [2026] })(api);
    });

    await user.click(headerStats());
    expect(await screen.findByRole("heading", { name: "Statistics" })).toBeTruthy();
    expect(router.history.location.pathname).toBe("/stats");

    await act(async () => {
      router.history.back();
      await Promise.resolve();
    });
    await screen.findByRole("heading", { name: "My games" });
    expect(router.history.location.pathname).toBe("/");
  });

  it("falls back to all time for an empty collection", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00Z") });
    const { router } = await open("/stats/2026");

    expect(
      await screen.findByRole("link", { name: "Connect Steam, PlayStation or Xbox" }),
    ).toBeTruthy();
    expect(router.history.location.pathname).toBe("/stats");
  });

  it("keeps the empty page of a past year", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00Z") });
    const { router } = await open(
      "/stats/2019",
      withYear({ ...NO_YEAR, year: 2019, years: [2026] }),
    );

    expect(await screen.findByText("No data for 2019.")).toBeTruthy();
    expect(router.history.location.pathname).toBe("/stats/2019");
  });

  it.each(["/stats", "/stats/2025", "/stats/2026"])("marks Statistics on %s", async (path) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00Z") });
    await open(path, (api) => {
      withStats(OVERVIEW)(api);
      withYear(YEAR)(api);
    });

    expect(statsLinks().map((link) => link.getAttribute("aria-current"))).toEqual(["page", "page"]);
  });
});
