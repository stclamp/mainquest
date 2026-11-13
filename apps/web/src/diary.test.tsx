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

const trophy = (name: string) => ({ name, iconUrl: null, type: "bronze", earnedRate: 8.3 });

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
  await setLanguage("en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the diary", () => {
  it("shows each day with what happened, and the day's total", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    const today = await screen.findByRole("region", { name: /November 13/u });
    expect(within(today).getByText("3 h 40 min")).toBeTruthy();
    expect(within(today).getByRole("link", { name: "Red Dead Redemption 2" })).toBeTruthy();
    expect(within(today).getByText("Reached the Marrows")).toBeTruthy();
    expect(within(today).getByRole("img", { name: "4.5 of 5" })).toBeTruthy();
    expect(within(today).getByText(/Started second playthrough/u)).toBeTruthy();

    const july = screen.getByRole("region", { name: /July 12/u });
    expect(within(july).getByText(/3 trophies/u)).toBeTruthy();
    expect(within(july).getByText("Second playthrough in 49 days · PlayStation 5")).toBeTruthy();
  });

  it("names a set shared with the PC version by its console", async () => {
    await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue({
        days: [
          {
            date: "2026-11-12",
            minutes: 0,
            items: [
              {
                kind: "achievements",
                game: GTA,
                provider: "psn",
                platform: "PS5,PSPC",
                items: [trophy("Bad Beat")],
              },
            ],
          },
        ],
        nextBefore: null,
      });
    });

    expect(await screen.findByText("PlayStation 5")).toBeTruthy();
    expect(screen.queryByText(/PSPC/u)).toBeNull();
  });

  it("names the set the same way on the game's page", () => {
    const set = { provider: "psn" as const, name: "Grand Theft Auto V", platform: "PS5,PSPC" };
    expect(labelOf(set, [set])).toBe("PlayStation 5");
    expect(labelOf({ ...set, platform: "PSPC" }, [set])).toBe("PC");
  });

  it("opens a day's trophies by name and folds them back", async () => {
    const { user } = await open("/diary", (api) => {
      api.diary.feed.mockResolvedValue(FEED);
    });

    const button = await screen.findByRole("button", { name: "Show names" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await user.click(button);
    expect(screen.getByText("Bad Beat")).toBeTruthy();
    expect(screen.getAllByText("Bronze trophy · 8.3% of players have it")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Collapse" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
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
    expect(screen.getByText(new RegExp(ru.diary.status_completed, "u"))).toBeTruthy();
    expect(
      screen.getByText(
        "\u0412\u0442\u043e\u0440\u043e\u0435 \u043f\u0440\u043e\u0445\u043e\u0436\u0434\u0435\u043d\u0438\u0435 \u0437\u0430 49 \u0434\u043d\u0435\u0439 · PlayStation 5",
      ),
    ).toBeTruthy();
    // A Russian heading, kept as escapes.
    expect(
      screen.getByRole("heading", {
        name: "13 \u043d\u043e\u044f\u0431\u0440\u044f, \u043f\u044f\u0442\u043d\u0438\u0446\u0430",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: ru.diary.add })).toBeTruthy();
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
