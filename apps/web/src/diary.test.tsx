import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";
import { labelOf } from "./achievements/Achievements.js";

type Api = ReturnType<typeof createFakeApi>;

const RDR = { gameId: "rdr", name: "Red Dead Redemption 2", coverUrl: null };
const GTA = { gameId: "gta", name: "Grand Theft Auto V", coverUrl: null };
const DREDGE = { gameId: "dredge", name: "Dredge", coverUrl: null };

let trophyId = 0;
const trophy = (name: string, extra: object = {}) => {
  trophyId += 1;
  return {
    id: String(trophyId),
    name,
    detail: `How to get ${name}`,
    iconUrl: null,
    type: "bronze",
    earnedRate: 8.3,
    earnedAt: "2026-07-12T12:00:00.000Z",
    ...extra,
  };
};

const FEED = {
  days: [
    {
      date: "2026-11-13",
      minutes: 220,
      items: [
        { kind: "played", game: RDR, provider: "steam", minutes: 130 },
        {
          kind: "note",
          game: DREDGE,
          id: "n1",
          minutes: 90,
          platform: "switch",
          platformName: "Nintendo Switch",
          text: "Reached the Marrows",
          counted: true,
        },
        { kind: "rated", game: DREDGE, rating: 9 },
        { kind: "playthroughStart", game: DREDGE, number: 2, platformName: null },
      ],
    },
    {
      date: "2026-07-12",
      minutes: 0,
      items: [
        {
          kind: "achievements",
          game: GTA,
          provider: "psn",
          platform: "PS5",
          items: [trophy("Moment of Truth"), trophy("Bad Beat"), trophy("Hot Ticket")],
        },
        {
          kind: "playthroughEnd",
          game: GTA,
          number: 2,
          result: "completed",
          days: 49,
          platformName: "PlayStation 5",
        },
      ],
    },
  ],
  nextBefore: null,
};

const day = (date: string, items: object[], minutes = 0) => ({
  days: [{ date, minutes, items }],
  nextBefore: null,
});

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
  return { api, router, history, user: userEvent.setup() };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-13T12:00:00Z") });
  await setLanguage("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the diary", () => {
  it("shows each day's games as tiles, the most played first, and the person's words", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    const today = await screen.findByRole("region", { name: /November 13/u });
    expect(within(today).getByText("3 h 40 min")).toBeTruthy();
    expect(within(today).getByText("played that day")).toBeTruthy();
    const names = within(today)
      .getAllByRole("listitem")
      .map((tile) => tile.querySelector("p")?.textContent);
    expect(names.slice(0, 2)).toEqual(["Red Dead Redemption 2", "Dredge"]);
    expect(within(today).getByText("Steam")).toBeTruthy();
    expect(within(today).getByText("«Reached the Marrows»")).toBeTruthy();
    expect(within(today).getByText(/Dredge · 1 h 30 min · Nintendo Switch/u)).toBeTruthy();
    expect(within(today).getByRole("img", { name: "4.5 of 5" })).toBeTruthy();
    expect(within(today).getByText("Started")).toBeTruthy();
    expect(within(today).getByText(/Started second playthrough/u)).toBeTruthy();

    const july = screen.getByRole("region", { name: /July 12/u });
    expect(within(july).getByText("3 trophies · PlayStation 5")).toBeTruthy();
    expect(within(july).getByText("Second playthrough in 49 days · PlayStation 5")).toBeTruthy();
    expect(within(july).getByText("Completed")).toBeTruthy();
  });

  it("opens the note from its quote", async () => {
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("dialog", { name: "Note" })).toBeTruthy();
  });

  it("names a set shared with the PC version by its console", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(
        day("2026-11-12", [
          {
            kind: "achievements",
            game: GTA,
            provider: "psn",
            platform: "PS5,PSPC",
            items: [trophy("Bad Beat")],
          },
        ]),
      );
    });

    expect(await screen.findByText("Trophy “Bad Beat” · PlayStation 5")).toBeTruthy();
    expect(screen.queryByText(/PSPC/u)).toBeNull();
  });

  it("names the set the same way on the game's page", () => {
    const set = { provider: "psn" as const, name: "Grand Theft Auto V", platform: "PS5,PSPC" };
    expect(labelOf(set, [set])).toBe("PlayStation 5");
    expect(labelOf({ ...set, platform: "PSPC" }, [set])).toBe("PC");
  });

  it("tells what a trophy is on hover and on focus, and closes on Escape", async () => {
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    const icon = await screen.findByRole("button", { name: "Bad Beat" });
    await user.hover(icon);
    const tip = await screen.findByRole("tooltip");
    expect(within(tip).getByText("Bad Beat")).toBeTruthy();
    expect(within(tip).getByText("How to get Bad Beat")).toBeTruthy();
    expect(within(tip).getByText("Bronze trophy · 8.3% of players have it")).toBeTruthy();
    expect(within(tip).getByText("Earned July 12, 2026")).toBeTruthy();
    expect(icon.getAttribute("aria-describedby")).toBe(tip.id);

    await user.unhover(icon);
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).toBeNull();
    });

    act(() => {
      screen.getByRole("button", { name: "Hot Ticket" }).focus();
    });
    expect(await screen.findByText("How to get Hot Ticket")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });

  it("lays a platinum's day on the game's colour, with the trophy's card", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(
        day("2026-08-10", [
          {
            kind: "platinum",
            game: GTA,
            platform: "PS5",
            item: trophy("Career Criminal", { type: "platinum", earnedRate: 0.1 }),
            total: 78,
            complete: true,
          },
          {
            kind: "playthroughEnd",
            game: GTA,
            number: 3,
            result: "completed",
            days: 12,
            platformName: "PlayStation 5",
          },
          { kind: "playthroughStart", game: DREDGE, number: 1, platformName: null },
        ]),
      );
    });

    const region = await screen.findByRole("region", { name: /August 10/u });
    expect(within(region).getByText("Platinum")).toBeTruthy();
    expect(within(region).getByText("Platinum trophy")).toBeTruthy();
    expect(within(region).getByText("Career Criminal")).toBeTruthy();
    expect(within(region).getByText("0.1% of players have it")).toBeTruthy();
    expect(within(region).getByText("All 78 trophies of the set · PlayStation 5")).toBeTruthy();
    const [gta, dredge] = within(region)
      .getAllByRole("listitem")
      .map((tile) => tile.textContent);
    expect(gta).toMatch(/^Completed.*Grand Theft Auto V/u);
    expect(dredge).toMatch(/^Started.*Dredge/u);
  });

  it("shows a Steam set earned whole by its last achievement and how long it took", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(
        day("2026-08-03", [
          {
            kind: "complete",
            game: DREDGE,
            provider: "steam",
            platform: "",
            earned: 50,
            total: 50,
            last: trophy("Shadow", { type: null, earnedRate: 4.3 }),
            firstOn: "2024-05-03",
          },
        ]),
      );
    });

    const region = await screen.findByRole("region", { name: /August 3/u });
    expect(within(region).getByText("All achievements")).toBeTruthy();
    expect(within(region).getByText("All Steam achievements")).toBeTruthy();
    expect(within(region).getByText("50 of 50")).toBeTruthy();
    expect(within(region).getByText(/The last one was “Shadow”/u)).toBeTruthy();
    expect(within(region).getByText("Set completed in 2 years 3 months")).toBeTruthy();
  });

  it("folds a seventh game too", async () => {
    const games = Array.from({ length: 7 }, (_, i) => ({
      kind: "played",
      game: { gameId: `g${String(i)}`, name: `Game ${String(i)}`, coverUrl: null },
      provider: "steam",
      minutes: 100 - i,
    }));
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(day("2026-11-13", games, 679));
    });

    expect(await screen.findByRole("button", { name: "+1 game" })).toBeTruthy();
  });

  it("shows six games of a busy day and opens the rest", async () => {
    const games = Array.from({ length: 8 }, (_, i) => ({
      kind: "played",
      game: { gameId: `g${String(i)}`, name: `Game ${String(i)}`, coverUrl: null },
      provider: "steam",
      minutes: 100 - i,
    }));
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(day("2026-11-13", games, 772));
    });

    const region = await screen.findByRole("region", { name: /November 13/u });
    expect(within(region).getAllByRole("link")).toHaveLength(6);
    await user.click(within(region).getByRole("button", { name: "+2 games" }));
    expect(within(region).getAllByRole("link")).toHaveLength(8);
    expect(document.activeElement).toBe(within(region).getByRole("link", { name: "Game 6" }));
    await user.click(within(region).getByRole("button", { name: "Collapse" }));
    expect(within(region).getAllByRole("link")).toHaveLength(6);
    expect(document.activeElement).toBe(within(region).getByRole("button", { name: "+2 games" }));
  });

  it("shows many games marked at once as one line, and lists them on request", async () => {
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue({
        days: [
          {
            date: "2026-11-13",
            minutes: 0,
            items: [
              {
                kind: "many",
                status: "completed",
                games: [RDR, GTA, DREDGE, RDR, GTA, DREDGE].map((g, i) => ({
                  ...g,
                  gameId: `${g.gameId}${String(i)}`,
                })),
              },
            ],
          },
        ],
        nextBefore: null,
      });
    });

    expect(await screen.findByText("6 games marked “Completed”")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show games" }));
    expect(screen.getAllByRole("link", { name: "Dredge" })).toHaveLength(2);
  });

  it("offers to sort an import only while something is left unsorted", async () => {
    const counts = { all: 3, unsorted: 2, playing: 1, completed: 0, want: 0, dropped: 0 };
    const imported = day("2026-11-13", [{ kind: "imported", provider: "steam", count: 2 }]);
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(imported);
      api.library.counts.mockResolvedValue(counts);
    });
    expect(await screen.findByText(/2 games came from Steam/u)).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Sort them" })).toBeTruthy();
  });

  it("shows an import without the link once everything is sorted", async () => {
    const { api } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(
        day("2026-11-13", [{ kind: "imported", provider: "steam", count: 1 }]),
      );
      api.library.counts.mockResolvedValue({
        all: 1,
        unsorted: 0,
        playing: 1,
        completed: 0,
        want: 0,
        dropped: 0,
      });
    });
    expect(await screen.findByText(/1 game came from Steam/u)).toBeTruthy();
    await waitFor(() => {
      expect(api.library.counts).toHaveBeenCalled();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("link", { name: "Sort them" })).toBeNull();
  });

  it("asks for time or words before saving a note, and saves one", async () => {
    const { api, user } = await open("/diary", (api) => {
      api.library.counts.mockResolvedValue({
        all: 1,
        unsorted: 0,
        playing: 1,
        completed: 0,
        want: 0,
        dropped: 0,
      });
      api.library.list.mockResolvedValue({
        items: [
          {
            ...DREDGE,
            releaseYear: 2023,
            status: "playing",
            rating: null,
            minutes: null,
            imported: false,
            services: [],
          },
        ],
        nextCursor: null,
      });
      api.diary.options.mockResolvedValue({
        platforms: [{ slug: "switch", name: "Nintendo Switch" }],
        defaultPlatform: null,
      });
      api.diary.add.mockResolvedValue({ id: "n2", gameId: "dredge" });
    });

    const add = await screen.findByRole("button", { name: "Add note" });
    await user.click(add);
    const dialog = await screen.findByRole("dialog", { name: "New note" });
    await user.click(await within(dialog).findByRole("button", { name: "Dredge" }));

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Time or words are needed")).toBeTruthy();
    expect(api.diary.add).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Hours" }), "1");
    await user.type(within(dialog).getByRole("textbox", { name: "Minutes" }), "30");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.diary.add).toHaveBeenCalledWith(
        expect.objectContaining({ gameId: "dredge", minutes: 90, platform: null, text: "" }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(add);
  });

  it("keeps the window and what was typed when saving fails", async () => {
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
      api.diary.update.mockRejectedValue(new Error("down"));
    });

    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Note" });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Not saved. Try again")).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Reached the Marrows",
    );
  });

  it("offers two ways in while there is nothing yet", async () => {
    await open("/diary");

    expect(
      await screen.findByText("Statuses, hours and achievements will show up here."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Find a game" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connect your library" })).toBeTruthy();
  });

  it("says the diary failed and tries again", async () => {
    const { api, user } = await open("/diary", (api) => {
      api.diary.feed.mockRejectedValueOnce(new Error("down"));
    });

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn't load the diary")).toBeTruthy();
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("Statuses, hours and achievements will show up here."),
    ).toBeTruthy();
    expect(api.diary.feed).toHaveBeenCalledTimes(2);
  });

  it("speaks Russian without a gender for the person", async () => {
    await setLanguage("ru");
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    expect(await screen.findByText(/3 \u0442\u0440\u043e\u0444\u0435\u044f/u)).toBeTruthy();
    expect(screen.getByText(ru.diary.badge_completed)).toBeTruthy();
    expect(
      screen.getByText(
        "\u0412\u0442\u043e\u0440\u043e\u0435 \u043f\u0440\u043e\u0445\u043e\u0436\u0434\u0435\u043d\u0438\u0435 \u0437\u0430 49 \u0434\u043d\u0435\u0439 · PlayStation 5",
      ),
    ).toBeTruthy();
    // A Russian date, kept as escapes: the day and month over the weekday.
    expect(
      screen.getByRole("heading", {
        name: "13 \u043d\u043e\u044f\u0431\u0440\u044f, \u043f\u044f\u0442\u043d\u0438\u0446\u0430",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: ru.diary.add })).toBeTruthy();
  });
});

function stripDays(end: string, marks: Record<string, { minutes: number; game?: object }>) {
  const last = Date.parse(`${end}T00:00:00Z`);
  return Array.from({ length: 70 }, (_, index) => {
    const date = new Date(last - (69 - index) * 86_400_000).toISOString().slice(0, 10);
    const mark = marks[date];
    return {
      date,
      minutes: mark?.minutes ?? 0,
      game: mark?.game ?? null,
      events: mark !== undefined,
    };
  });
}

describe("the diary's strip", () => {
  it("brings the feed to a day picked a month back and marks its date", async () => {
    const { api, user } = await open("/diary", (api) => {
      api.diary.strip.mockResolvedValue({
        days: stripDays("2026-11-13", {
          "2026-10-13": { minutes: 120, game: { gameId: "rdr", coverUrl: null } },
          "2026-11-13": { minutes: 0 },
        }),
        hoursSince: "2026-10-01",
      });
      api.diary.feed.mockImplementation((input?: { before?: string }) =>
        Promise.resolve(
          input?.before === undefined
            ? {
                ...day("2026-11-13", [{ kind: "rated", game: RDR, rating: 8 }]),
                nextBefore: "2026-11-13",
              }
            : day(
                "2026-10-13",
                [{ kind: "played", game: RDR, provider: "steam", minutes: 120 }],
                120,
              ),
        ),
      );
    });

    const strip = await screen.findByRole("region", { name: "The last 10 weeks" });
    expect(within(strip).getByText(/Hours by day since October 1, 2026/u)).toBeTruthy();
    expect(
      within(strip).getByRole("button", { name: "November 13: events without hours" }),
    ).toBeTruthy();
    // Days with nothing in them are not stops on the way.
    expect(within(strip).getAllByRole("button")).toHaveLength(2);

    await user.click(within(strip).getByRole("button", { name: "October 13: 2 h" }));
    const october = await screen.findByRole("region", { name: /October 13/u });
    expect(api.diary.feed).toHaveBeenCalledWith(expect.objectContaining({ before: "2026-11-13" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(october);
    });
    expect(october.getAttribute("data-picked")).toBe("true");
  });

  it("leaves out the line about hours without connections, and stays away when empty", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
      api.diary.strip.mockResolvedValue({
        days: stripDays("2026-11-13", { "2026-11-13": { minutes: 220 } }),
        hoursSince: null,
      });
    });

    const strip = await screen.findByRole("region", { name: "The last 10 weeks" });
    expect(within(strip).queryByText(/Hours by day/u)).toBeNull();
  });
});

const AUGUST = {
  days: [
    {
      date: "2026-08-10",
      minutes: 125,
      items: [
        {
          kind: "platinum",
          game: GTA,
          platform: "PS5",
          item: trophy("Career Criminal", { type: "platinum" }),
          total: 78,
          complete: true,
        },
        { kind: "played", game: GTA, provider: "psn", minutes: 125 },
        {
          kind: "achievements",
          game: GTA,
          provider: "psn",
          platform: "PS5",
          items: [trophy("Pure Gold")],
        },
      ],
    },
    {
      date: "2026-08-04",
      minutes: 220,
      items: [
        { kind: "played", game: RDR, provider: "steam", minutes: 130 },
        {
          kind: "note",
          game: DREDGE,
          id: "n1",
          minutes: 90,
          platform: null,
          platformName: null,
          text: "",
          counted: true,
        },
        {
          kind: "playthroughEnd",
          game: DREDGE,
          number: 1,
          result: "completed",
          days: 10,
          platformName: null,
        },
      ],
    },
  ],
  start: "2026-07-02",
};

describe("the diary's calendar", () => {
  const openCalendar = (path = "/diary?view=calendar&month=2026-08") =>
    open(path, (api) => {
      api.diary.range.mockResolvedValue(AUGUST);
    });

  it("lays out a month from Monday with covers, hours and marks", async () => {
    const { api } = await openCalendar();

    expect(await screen.findByRole("heading", { name: "August 2026" })).toBeTruthy();
    expect(api.diary.range).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2026-07-27", to: "2026-09-06" }),
    );
    expect(screen.getByText("Mon")).toBeTruthy();
    expect(screen.getByText("Played this month: 5 h 45 min")).toBeTruthy();
    const busy = await screen.findByRole("button", {
      name: "August 4: Red Dead Redemption 2, Dredge",
    });
    expect(within(busy).getByText("3 h 40 min")).toBeTruthy();
    expect(busy.querySelectorAll("img, span[class*='mini']").length).toBeGreaterThan(0);
    const platinum = screen.getByRole("button", {
      name: "August 10: Grand Theft Auto V, platinum",
    });
    expect(within(platinum).getByText("Platinum")).toBeTruthy();
    expect(within(platinum).getByText("Grand Theft Auto V")).toBeTruthy();
  });

  it("goes no further back than the first event", async () => {
    const { user } = await openCalendar("/diary?view=calendar&month=2026-07");

    const previous = await screen.findByRole("button", { name: "Previous month" });
    expect(previous).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByRole("heading", { name: "August 2026" })).toBeTruthy();
  });

  it("goes no further on than this month", async () => {
    await openCalendar("/diary?view=calendar");

    expect(await screen.findByRole("heading", { name: "November 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next month" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Previous month" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("opens a day under its week, closes on Escape and gives focus back", async () => {
    const { router, user } = await openCalendar();

    const cell = await screen.findByRole("button", { name: /^August 4:/u });
    await user.click(cell);
    const panel = await screen.findByRole("region", { name: "Tuesday, August 4" });
    expect(cell.getAttribute("aria-expanded")).toBe("true");
    expect(within(panel).getByRole("link", { name: "Dredge" })).toBeTruthy();
    expect(within(panel).getByText("Completed")).toBeTruthy();
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        view: "calendar",
        month: "2026-08",
        day: "2026-08-04",
      });
    });

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Tuesday, August 4" })).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^August 4:/u }));
  });

  it("closes an open trophy tip before the day", async () => {
    const { user } = await openCalendar("/diary?view=calendar&month=2026-08&day=2026-08-10");

    const panel = await screen.findByRole("region", { name: "Monday, August 10" });
    act(() => {
      within(panel).getByRole("button", { name: "Pure Gold" }).focus();
    });
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
    expect(screen.getByRole("region", { name: "Monday, August 10" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Monday, August 10" })).toBeNull();
    });
  });

  it("opens the month and the day an address names", async () => {
    await openCalendar("/diary?view=calendar&month=2026-08&day=2026-08-10");

    const panel = await screen.findByRole("region", { name: "Monday, August 10" });
    expect(within(panel).getByText("Platinum trophy")).toBeTruthy();
  });

  it("opens the month of an address's day, not another one", async () => {
    const { router } = await openCalendar("/diary?view=calendar&month=2026-03&day=2026-08-10");

    expect(await screen.findByRole("heading", { name: "August 2026" })).toBeTruthy();
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        view: "calendar",
        month: "2026-08",
        day: "2026-08-10",
      });
    });
  });
});

describe("the diary's view", () => {
  it("keeps the calendar once picked, and in the address", async () => {
    const { api, router, user } = await open("/diary");

    await user.click(await screen.findByRole("button", { name: "Calendar" }));
    expect(api.library.setView).toHaveBeenCalledWith({ diaryView: "calendar" });
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ view: "calendar" });
    });
    expect(screen.getByRole("button", { name: "Calendar" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("opens the stored view", async () => {
    await open("/diary", (api) => {
      api.library.view.mockResolvedValue({
        view: "grid6",
        showNames: false,
        diaryView: "calendar",
      });
    });

    expect(await screen.findByRole("button", { name: "Previous month" })).toBeTruthy();
  });

  it("opens a link's view without storing it", async () => {
    const { api } = await open("/diary?view=feed", (api) => {
      api.library.view.mockResolvedValue({
        view: "grid6",
        showNames: false,
        diaryView: "calendar",
      });
    });

    const feed = await screen.findByRole("button", { name: "Feed" });
    await waitFor(() => {
      expect(api.library.view).toHaveBeenCalled();
    });
    expect(feed.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Previous month" })).toBeNull();
    expect(api.library.setView).not.toHaveBeenCalled();
  });

  it("says so when the view could not be stored, and keeps it", async () => {
    const { user } = await open("/diary", (api) => {
      api.library.setView.mockRejectedValue(new Error("down"));
    });

    await user.click(await screen.findByRole("button", { name: "Calendar" }));
    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Calendar" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("goes back to this month from an address ahead of it", async () => {
    const { router } = await open("/diary?view=calendar&month=2030-01");

    expect(await screen.findByRole("heading", { name: "November 2026" })).toBeTruthy();
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ view: "calendar" });
    });
  });

  it("puts an unknown view right without a new step in history", async () => {
    const { router, history } = await open("/diary?view=year");

    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("");
    });
    expect(history.length).toBe(1);
  });

  it("speaks Russian in the calendar", async () => {
    await setLanguage("ru");
    await open("/diary?view=calendar&month=2026-08", (api) => {
      api.diary.range.mockResolvedValue(AUGUST);
    });

    expect(
      await screen.findByRole("heading", { name: "\u0410\u0432\u0433\u0443\u0441\u0442 2026" }),
    ).toBeTruthy();
    expect(screen.getByText("\u041f\u043d")).toBeTruthy();
    expect(await screen.findByText(ru.diary.markPlatinum)).toBeTruthy();
  });
});

const GAME = {
  id: "gta",
  name: "Grand Theft Auto V",
  releaseYear: 2013,
  coverUrl: null,
  genres: [],
  platforms: [{ slug: "ps5", name: "PlayStation 5" }],
  summary: "Los Santos.",
  summaryLanguage: "en",
  igdbUrl: "https://www.igdb.com/games/gta",
  backgroundUrl: null,
  logoUrl: null,
  fetchedAt: "2026-11-06T10:00:00.000Z",
};

const ENTRY = {
  gameId: "gta",
  status: "completed",
  rating: null,
  note: "",
  addedAt: "2026-11-06T10:00:00.000Z",
  updatedAt: "2026-11-06T10:00:00.000Z",
  playtime: { minutes: 600, since: null, bySource: [], fromDiary: true },
  trophies: [
    {
      provider: "psn",
      setId: "NPWR1",
      name: "Grand Theft Auto V",
      platform: "PS5",
      earned: 33,
      total: 155,
      progress: 20,
      platinum: false,
    },
  ],
};

async function openGame(query = "", entry: object | null = ENTRY) {
  return open(`/games/gta${query}`, (api) => {
    api.catalog.game.mockResolvedValue(GAME);
    api.library.entry.mockResolvedValue(entry);
    api.playthrough.list.mockResolvedValue([
      {
        id: "p2",
        number: 2,
        platform: "ps5",
        platformName: "PlayStation 5",
        startedOn: "2026-05-26",
        finishedOn: "2026-07-13",
        result: "completed",
        note: "",
      },
    ]);
  });
}

const gameTabs = () => screen.findByRole("navigation", { name: "Game sections" });

describe("the tabs of a game's page", () => {
  it("open About first and keep the others in the address", async () => {
    const { router, user } = await openGame();

    const tabs = await gameTabs();
    const links = within(tabs).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "About",
      "Achievements 33 of 155",
      "History",
    ]);
    expect(links[0]?.getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Los Santos.")).toBeTruthy();

    await user.click(within(tabs).getByRole("link", { name: "History" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ tab: "history" });
    });
    expect(await screen.findByText("Second")).toBeTruthy();
    expect(screen.getByText("Completed · 49 days")).toBeTruthy();
    expect(screen.queryByText("Los Santos.")).toBeNull();
  });

  it("open Achievements from a line of the progress strip", async () => {
    const { router, user } = await openGame();

    await user.click(await screen.findByRole("link", { name: /^PlayStation 5:/u }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ tab: "achievements" });
    });
  });

  it("refuse a playthrough that ends before it starts", async () => {
    const { api, user } = await openGame("?tab=history");

    await user.click(await screen.findByRole("button", { name: /Second/u }));
    const dialog = await screen.findByRole("dialog", { name: "Second playthrough" });
    const start = within(dialog).getByLabelText("Started");
    await user.clear(start);
    await user.type(start, "2026-08-01");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Not before the start")).toBeTruthy();
    expect(api.playthrough.update).not.toHaveBeenCalled();
  });

  it("show a game's own strip and days of lines in History, without a calendar", async () => {
    const { api } = await open("/games/gta?tab=history", (api) => {
      api.catalog.game.mockResolvedValue(GAME);
      api.library.entry.mockResolvedValue(ENTRY);
      api.diary.strip.mockResolvedValue({
        days: stripDays("2026-08-10", { "2026-08-10": { minutes: 125 } }),
        hoursSince: "2026-07-01",
      });
      api.diary.feed.mockResolvedValue({
        days: [AUGUST.days[0]],
        nextBefore: null,
      });
    });

    expect(
      await screen.findByRole("region", { name: "Hours of this game over 10 weeks" }),
    ).toBeTruthy();
    expect(api.diary.strip).toHaveBeenCalledWith({ gameId: "gta" });
    const august = await screen.findByRole("region", { name: /August 10/u });
    expect(within(august).getByText("Platinum")).toBeTruthy();
    expect(within(august).getByText("Played")).toBeTruthy();
    expect(within(august).getByText("Platinum trophy")).toBeTruthy();
    expect(within(august).queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button", { name: "Calendar" })).toBeNull();
  });

  it("show hours from the diary for a game without imported ones", async () => {
    await openGame();
    expect(await screen.findByText("from your diary notes")).toBeTruthy();
  });

  it("put an unknown tab right without a new step in history", async () => {
    const { router, history } = await openGame("?tab=foo");

    await gameTabs();
    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("");
    });
    expect(history.length).toBe(1);
  });

  it("have no row for a game outside the collection", async () => {
    await openGame("?tab=history", null);

    expect(await screen.findByText("Los Santos.")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Game sections" })).toBeNull();
  });
});
