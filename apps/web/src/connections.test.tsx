import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ADMIN, createFakeApi, MEMBER, NO_GAMES, NO_STATS, STEAM_CARD } from "./auth/fake-api.js";
import type { SessionUser } from "./auth/session.js";
import { setLanguage } from "./i18n.js";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const CONNECTION = {
  id: "c1",
  status: "ok",
  profile: "robinwalker",
  displayName: "Robin",
  avatarUrl: null,
  syncedAt: null,
  progress: null,
  gameCount: 789,
  unmatchedCount: 23,
  firstSnapshotDate: "2026-11-10",
  nextSyncAt: null,
};

const withConnection = (fields: object, card: object = {}) => ({
  cards: [{ ...STEAM_CARD, ...card, connection: { ...CONNECTION, ...fields } }],
  timeZone: "Europe/Kyiv",
});

async function open(
  path: string,
  prepare: (api: Api) => void = () => undefined,
  user: SessionUser = ADMIN,
) {
  const api = createFakeApi({ user });
  prepare(api);
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  queryClient.setQueryData(["library", "view"], {
    view: "grid6",
    showNames: false,
    diaryView: "feed",
  });
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("main");
  return { api, queryClient, user: userEvent.setup() };
}

const steam = () => screen.findByRole("region", { name: "Steam" });

beforeEach(() => setLanguage("en"));

describe("connecting Steam", () => {
  it("refuses text that can't be a profile before asking the server", async () => {
    const { api, user } = await open("/connections");
    await user.type(await screen.findByLabelText("Steam profile link"), "abc def");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    expect(screen.getByText(/doesn't look like a profile link/)).toBeTruthy();
    expect(api.connections.connect).not.toHaveBeenCalled();
  });

  it("connects with the browser's time zone and shows the import starting", async () => {
    const pending = { status: "pending", progress: { done: 0, total: 0 }, gameCount: 0 };
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.connect.mockResolvedValue({ ...CONNECTION, ...pending });
    });
    api.connections.list.mockResolvedValue(withConnection(pending));
    await user.type(await screen.findByLabelText("Steam profile link"), "robinwalker");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    expect(api.connections.connect).toHaveBeenCalledWith({
      provider: "steam",
      profile: "robinwalker",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(await screen.findByText("Getting the list of games from Steam")).toBeTruthy();
  });

  it("names the profile plainly until Steam sends the name", async () => {
    const profile = "https://steamcommunity.com/profiles/76561197960287930";
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue(
        withConnection({ status: "pending", profile, displayName: null, gameCount: 0 }),
      );
    });

    const region = await steam();
    expect(within(region).getByText("Steam profile")).toBeTruthy();
    expect(within(region).getByText("S")).toBeTruthy();
    expect(within(region).queryByText(profile)).toBeNull();
  });

  it("counts the import and keeps sync now off until it is done", async () => {
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue(
        withConnection({ status: "syncing", progress: { done: 340, total: 812 } }),
      );
    });

    const region = await steam();
    expect(within(region).getByText("Importing: 340 of 812")).toBeTruthy();
    const bar = within(region).getByRole("progressbar", {
      name: "Importing from Steam: 340 of 812",
    });
    expect(bar.getAttribute("aria-valuenow")).toBe("340");
    expect(
      within(region).getByRole("button", { name: "Sync now" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("shows a finished import with the start of its history", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withConnection({}));
      fake.connections.sync.mockResolvedValue({ ...CONNECTION, status: "syncing" });
    });

    const region = await steam();
    expect(within(region).getByText("789 games in the collection")).toBeTruthy();
    expect(within(region).getByText(/hours history since November 10, 2026/)).toBeTruthy();
    expect(within(region).getByText("Robin")).toBeTruthy();

    await user.click(within(region).getByRole("button", { name: "Sync now" }));
    expect(api.connections.sync).toHaveBeenCalledWith({ id: "c1" });
  });

  it("explains a private profile and checks again on request", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withConnection({ status: "private" }));
      fake.connections.sync.mockResolvedValue({ ...CONNECTION, status: "syncing" });
    });

    const region = await steam();
    expect(within(region).getByText(/Your game details are private/)).toBeTruthy();
    await user.click(within(region).getByRole("button", { name: "Check again" }));
    expect(api.connections.sync).toHaveBeenCalledWith({ id: "c1" });
  });

  it("asks for the link again when the profile wasn't found", async () => {
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue(withConnection({ status: "not_found" }));
    });

    const region = await steam();
    expect(within(region).getByText("Profile not found. Check the link.")).toBeTruthy();
    expect(within(region).getByLabelText("Steam profile link")).toBeTruthy();
  });

  it("says Steam will be tried again when it didn't answer", async () => {
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue(withConnection({ status: "unavailable" }));
    });

    expect(
      within(await steam()).getByText("Steam didn't answer. We'll try again ourselves."),
    ).toBeTruthy();
  });

  it("says an empty profile has no games", async () => {
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue(withConnection({ gameCount: 0, unmatchedCount: 0 }));
    });

    expect(within(await steam()).getByText("No games in the profile")).toBeTruthy();
  });

  it("points the admin to the keys when the Steam key is missing", async () => {
    await open("/connections", (api) => {
      api.connections.list.mockResolvedValue({
        cards: [{ ...STEAM_CARD, available: false }],
        timeZone: null,
      });
    });

    const region = await steam();
    expect(within(region).getByText(/admin hasn't set a Steam Web API key/)).toBeTruthy();
    expect(within(region).getByRole("link", { name: "API keys" }).getAttribute("href")).toBe(
      "/settings/keys",
    );
    expect(within(region).queryByLabelText("Steam profile link")).toBeNull();
  });

  it("gives a member no link to the keys", async () => {
    await open(
      "/connections",
      (api) => {
        api.connections.list.mockResolvedValue({
          cards: [{ ...STEAM_CARD, available: false }],
          timeZone: null,
        });
      },
      MEMBER,
    );

    expect(within(await steam()).queryByRole("link", { name: "API keys" })).toBeNull();
  });

  it("disconnects after asking, and offers the field again", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withConnection({}));
    });
    await user.click(within(await steam()).getByRole("button", { name: "Disconnect" }));

    const dialog = await screen.findByRole("dialog", { name: "Disconnect Steam?" });
    expect(within(dialog).getByText(/Games, hours and history stay/)).toBeTruthy();
    api.connections.list.mockResolvedValue({ cards: [STEAM_CARD], timeZone: "Europe/Kyiv" });
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    expect(api.connections.disconnect).toHaveBeenCalledWith({ id: "c1" });
    expect(await screen.findByLabelText("Steam profile link")).toBeTruthy();
  });

  it("keeps the window open with a message when disconnecting fails", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withConnection({}));
    });
    api.connections.disconnect.mockRejectedValue(new Error("down"));
    await user.click(within(await steam()).getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    expect(await within(dialog).findByText("Didn't work. Try again")).toBeTruthy();
  });

  it("tells the server the browser's time zone when it differs", async () => {
    const { api } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue({ cards: [STEAM_CARD], timeZone: "Mars/Olympus" });
    });

    await waitFor(() => {
      expect(api.connections.setTimeZone).toHaveBeenCalledWith({
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    });
  });
});

const GAME = {
  gameId: "g1",
  name: "Elden Ring",
  releaseYear: 2022,
  coverUrl: null,
  status: "unsorted",
  rating: null,
  minutes: 12_720,
  imported: true,
  services: ["steam"],
};

const recentGame = (id: number, name: string, days = 1) => ({
  gameId: `r${String(id)}`,
  name,
  coverUrl: null,
  lastPlayedAt: new Date(Date.now() - days * 24 * 60 * 60_000).toISOString(),
  minutes: 12_720,
});

function withHome(api: Api) {
  api.library.list.mockResolvedValue({ items: [GAME], nextCursor: null });
  api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, unsorted: 1 });
}

describe("my games during an import", () => {
  it("shows the count above the collection", async () => {
    await open("/", (api) => {
      withHome(api);
      api.connections.list.mockResolvedValue(
        withConnection({ status: "syncing", progress: { done: 340, total: 812 } }),
      );
    });

    expect(await screen.findByText("Importing from Steam: 340 of 812")).toBeTruthy();
    expect(
      screen.getByRole("progressbar", { name: "Importing from Steam: 340 of 812" }),
    ).toBeTruthy();
  });

  it("adds games to the grid on every check while the import runs, and once more at the end", async () => {
    const { api, queryClient } = await open("/", (fake) => {
      withHome(fake);
      fake.connections.list.mockResolvedValue(
        withConnection({ status: "syncing", progress: { done: 100, total: 812 } }),
      );
    });
    await screen.findByText("Importing from Steam: 100 of 812");
    await waitFor(() => {
      expect(api.library.list.mock.calls.length).toBeGreaterThan(0);
    });

    const before = api.library.list.mock.calls.length;
    api.connections.list.mockResolvedValue(
      withConnection({ status: "syncing", progress: { done: 200, total: 812 } }),
    );
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    await waitFor(() => {
      expect(api.library.list.mock.calls.length).toBeGreaterThan(before);
    });

    const during = api.library.list.mock.calls.length;
    api.connections.list.mockResolvedValue(withConnection({}));
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    await waitFor(() => {
      expect(api.library.list.mock.calls.length).toBeGreaterThan(during);
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows the import on empty statistics instead of an offer to connect, then the numbers", async () => {
    const { api, queryClient } = await open("/stats", (fake) => {
      fake.connections.list.mockResolvedValue(
        withConnection({ status: "syncing", progress: { done: 100, total: 812 } }),
      );
    });
    expect(await screen.findByText("Importing from Steam: 100 of 812")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Connect/u })).toBeNull();
    expect(screen.queryByRole("link", { name: "find your first game" })).toBeNull();

    const withGames = (games: number) => ({
      ...NO_STATS,
      totals: { minutes: 0, games, completed: 0 },
    });
    api.stats.overview.mockResolvedValue(withGames(200));
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    expect((await screen.findByText(/games,/u)).textContent).toContain("200 games");

    // Numbers on screen stay put until the import is over.
    const during = api.stats.overview.mock.calls.length;
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    expect(api.stats.overview.mock.calls.length).toBe(during);

    api.stats.overview.mockResolvedValue(withGames(812));
    api.connections.list.mockResolvedValue(withConnection({}));
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    await waitFor(() => {
      expect(screen.getByText(/games,/u).textContent).toContain("812 games");
    });
  });

  it("waits for the numbers after an import, without an offer to connect", async () => {
    const { api, queryClient } = await open("/stats", (fake) => {
      fake.connections.list.mockResolvedValue(withConnection({ status: "syncing" }));
    });
    await screen.findByText(/once there are games/u);

    let answer: (overview: unknown) => void = () => undefined;
    api.stats.overview.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    api.connections.list.mockResolvedValue(withConnection({}));
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    expect(screen.queryByRole("link", { name: /^Connect/u })).toBeNull();

    answer({ ...NO_STATS, totals: { minutes: 0, games: 5, completed: 0 } });
    expect((await screen.findByText(/games,/u)).textContent).toContain("5 games");
  });

  it("keeps the import line on empty statistics when a check fails", async () => {
    const { api, queryClient } = await open("/stats", (fake) => {
      fake.connections.list.mockResolvedValue(
        withConnection({ status: "syncing", progress: { done: 100, total: 812 } }),
      );
    });
    await screen.findByText("Importing from Steam: 100 of 812");

    const before = api.stats.overview.mock.calls.length;
    api.stats.overview.mockRejectedValue(new Error("down"));
    await act(() => queryClient.refetchQueries({ queryKey: ["connections", "list"] }));
    await waitFor(() => {
      expect(api.stats.overview.mock.calls.length).toBeGreaterThan(before);
    });
    expect(screen.getByText("Importing from Steam: 100 of 812")).toBeTruthy();
    expect(screen.queryByText("Could not load the statistics")).toBeNull();
  });

  it("still offers to connect on empty statistics when the connections do not load", async () => {
    await open("/stats", (fake) => {
      fake.connections.list.mockRejectedValue(new Error("down"));
    });

    expect(await screen.findByRole("link", { name: /^Connect/u })).toBeTruthy();
  });

  it("shows nothing once no import runs", async () => {
    await open("/", (api) => {
      withHome(api);
      api.connections.list.mockResolvedValue(withConnection({}));
    });

    await screen.findByRole("link", { name: "Elden Ring" });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("writes hours under the cover, and nothing for a game never played", async () => {
    await open("/", (api) => {
      api.library.list.mockResolvedValue({
        items: [
          GAME,
          { ...GAME, gameId: "g2", name: "Hollow Knight", minutes: 40 },
          { ...GAME, gameId: "g3", name: "Disco Elysium", minutes: null },
        ],
        nextCursor: null,
      });
      api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 3, unsorted: 3 });
    });

    const captionOf = async (name: string) =>
      (await screen.findByRole("link", { name })).closest("li")?.textContent ?? "";
    expect(await captionOf("Elden Ring")).toContain("212 h");
    expect(await captionOf("Hollow Knight")).toContain("40 min");
    expect(await captionOf("Disco Elysium")).not.toMatch(/\d+ (h|min)/u);
  });

  it("always asks before removing a Steam game, and warns it won't come back", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.library.list.mockResolvedValue({
        items: [{ ...GAME, status: "want" }],
        nextCursor: null,
      });
      fake.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, want: 1 });
    });
    await user.click(await screen.findByRole("button", { name: "Elden Ring: status and rating" }));
    // Choosing the current status again is how the panel removes a game.
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    const dialog = await screen.findByRole("dialog", { name: /Remove/ });

    expect(within(dialog).getByText("It won't come back on the next sync.")).toBeTruthy();
    expect(api.library.remove).not.toHaveBeenCalled();
  });
});

describe("recently played", () => {
  const strip = () => screen.findByRole("region", { name: "Recently played" });

  it("names three games and counts the rest", async () => {
    await open("/", (api) => {
      withHome(api);
      api.connections.recentlyPlayed.mockResolvedValue({
        games: [
          recentGame(1, "Elden Ring"),
          recentGame(2, "Hades", 3),
          recentGame(3, "Celeste", 2),
          recentGame(4, "Portal 2"),
        ],
        more: 1,
      });
    });

    const region = await strip();
    expect(within(region).getAllByRole("button", { name: /^Playing: / })).toHaveLength(3);
    expect(within(region).getByText("and 2 more")).toBeTruthy();
    expect(within(region).getByText("3 days ago · 212 h")).toBeTruthy();
  });

  it("marks a game as playing at once and takes it off the hint", async () => {
    const { api, user } = await open("/", (fake) => {
      withHome(fake);
      fake.connections.recentlyPlayed.mockResolvedValue({
        games: [recentGame(1, "Elden Ring"), recentGame(2, "Hades")],
        more: 0,
      });
    });

    await user.click(within(await strip()).getByRole("button", { name: "Playing: Elden Ring" }));
    expect(api.library.set).toHaveBeenCalledWith({ gameId: "r1", status: "playing" });
    expect(within(await strip()).queryByRole("button", { name: "Playing: Elden Ring" })).toBeNull();
  });

  it("puts the game back and says so when the server refuses", async () => {
    const { api, user } = await open("/", (fake) => {
      withHome(fake);
      fake.connections.recentlyPlayed.mockResolvedValue({
        games: [recentGame(1, "Elden Ring")],
        more: 0,
      });
    });
    api.library.set.mockRejectedValue(new Error("down"));

    await user.click(within(await strip()).getByRole("button", { name: "Playing: Elden Ring" }));
    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(within(await strip()).getByRole("button", { name: "Playing: Elden Ring" })).toBeTruthy();
  });

  it("hides the games shown", async () => {
    const { api, user } = await open("/", (fake) => {
      withHome(fake);
      fake.connections.recentlyPlayed.mockResolvedValue({
        games: [recentGame(1, "Elden Ring"), recentGame(2, "Hades")],
        more: 0,
      });
    });

    await user.click(within(await strip()).getByRole("button", { name: "Hide" }));
    expect(api.connections.dismissRecent).toHaveBeenCalledWith({ gameIds: ["r1", "r2"] });
    expect(screen.queryByRole("region", { name: "Recently played" })).toBeNull();
  });

  it("is left out when there is nothing to suggest", async () => {
    await open("/", withHome);

    await screen.findByRole("link", { name: "Elden Ring" });
    expect(screen.queryByRole("region", { name: "Recently played" })).toBeNull();
  });
});

describe("the game page", () => {
  it("says the Steam hours and when their daily history starts", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue({
        gameId: "1",
        status: "playing",
        rating: null,
        note: "",
        addedAt: "2026-11-10T10:00:00.000Z",
        updatedAt: "2026-11-10T10:00:00.000Z",
        playtime: {
          minutes: 1860,
          since: "2026-11-10",
          bySource: [{ provider: "steam", minutes: 1860 }],
        },
        trophies: [],
      });
    });

    expect(await screen.findByText("31 h")).toBeTruthy();
    expect(screen.getByText("on Steam")).toBeTruthy();
    expect(screen.getByText("Daily history since November 10, 2026")).toBeTruthy();
  });

  it("says nothing about hours for a game added by hand", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue({
        gameId: "1",
        status: "playing",
        rating: null,
        note: "",
        addedAt: "2026-11-10T10:00:00.000Z",
        updatedAt: "2026-11-10T10:00:00.000Z",
        playtime: null,
        trophies: [],
      });
    });

    await screen.findByRole("heading", { level: 1, name: "Hades" });
    expect(screen.queryByText(/on Steam/)).toBeNull();
  });
});
