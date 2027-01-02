import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ADMIN, createFakeApi, NO_GAMES, STEAM_CARD } from "./auth/fake-api.js";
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
  unmatchedCount: 2,
  firstSnapshotDate: "2026-11-10",
  nextSyncAt: null,
};

const CONNECTED = { cards: [{ ...STEAM_CARD, connection: CONNECTION }], timeZone: "UTC" };

const HALF_LIFE = { id: "i1", name: "Half-Life: Source", minutes: 600 };
const WALLPAPER = { id: "i2", name: "Wallpaper Engine™", minutes: 3000 };

const itemsPage = (items: object[], counts = { unmatched: items.length, hidden: 0 }) => ({
  items,
  nextCursor: null,
  counts,
});

interface Item {
  gameId: string;
  name: string;
  releaseYear: number | null;
  coverUrl: string | null;
  status: string;
  rating: number | null;
  minutes: number | null;
  imported: boolean;
  services: string[];
}

const game = (id: number, fields: Partial<Item> = {}): Item => ({
  gameId: String(id),
  name: `Game ${String(id)}`,
  releaseYear: 2020,
  coverUrl: null,
  status: "unsorted",
  rating: null,
  minutes: null,
  imported: true,
  services: ["steam"],
  ...fields,
});

const refused = () => new ORPCError("INTERNAL_SERVER_ERROR");

async function open(path: string, prepare: (api: Api) => void, view = "grid6") {
  const api = createFakeApi({ user: ADMIN });
  api.connections.list.mockResolvedValue(CONNECTED);
  prepare(api);
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  queryClient.setQueryData(["library", "view"], { view, showNames: false, diaryView: "feed" });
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

beforeEach(() => setLanguage("en"));

describe("games not found in the catalog", () => {
  const withItems = (api: Api) => {
    api.connections.items.mockImplementation(((input: { state: string }) =>
      Promise.resolve(
        input.state === "hidden"
          ? itemsPage([], { unmatched: 2, hidden: 0 })
          : itemsPage([HALF_LIFE, WALLPAPER]),
      )) as never);
  };

  it("are reached from the Steam card", async () => {
    const { router, user } = await open("/connections", withItems);

    await user.click(await screen.findByRole("link", { name: "Not found in catalog: 2" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/connections/unmatched");
    });
    expect(await screen.findByText("Half-Life: Source")).toBeTruthy();
    expect(
      screen.getByRole("tab", { name: /^Not found\s*\(2\)$/ }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByText("50 h")).toBeTruthy();
  });

  it("are linked to the game picked in the catalog", async () => {
    const { api, user } = await open("/connections/unmatched", (fake) => {
      withItems(fake);
      fake.catalog.search.mockResolvedValue({
        state: "ok",
        games: [{ id: "g9", name: "Half-Life", releaseYear: 2004, coverUrl: null, entry: null }],
      });
    });

    await user.click(await screen.findByRole("button", { name: "Find: Half-Life: Source" }));
    const field = screen.getByRole("searchbox", {
      name: "Find “Half-Life: Source” in the catalog",
    });
    expect((field as HTMLInputElement).value).toBe("Half-Life: Source");
    expect(document.activeElement).toBe(field);

    await user.click(await screen.findByRole("button", { name: /Half-Life\s*2004/ }));

    expect(api.connections.bind).toHaveBeenCalledWith({ itemId: "i1", gameId: "g9" });
    expect(screen.queryByText("Half-Life: Source")).toBeNull();
    expect(screen.getByText("Linked: Half-Life: Source")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^Not found\s*\(1\)$/ })).toBeTruthy();
    // Focus moves on to the next row instead of falling to the top of the page.
    expect(document.activeElement?.textContent).toBe("Find");
  });

  it("search without the trademark sign, and Esc closes the search", async () => {
    const { api, user } = await open("/connections/unmatched", withItems);

    const find = await screen.findByRole("button", { name: "Find: Wallpaper Engine™" });
    await user.click(find);
    expect(find.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => {
      expect(api.catalog.search).toHaveBeenCalledWith({ q: "Wallpaper Engine", limit: 30 });
    });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(document.activeElement).toBe(find);
  });

  it("say so when the catalog is down", async () => {
    const { user } = await open("/connections/unmatched", (fake) => {
      withItems(fake);
      fake.catalog.search.mockResolvedValue({ state: "unavailable", games: [] });
    });

    await user.click(await screen.findByRole("button", { name: "Find: Half-Life: Source" }));

    expect(await screen.findByText("Catalog unavailable. Try again later.")).toBeTruthy();
  });

  it("are hidden and brought back", async () => {
    const { api, user } = await open("/connections/unmatched", withItems);

    await user.click(await screen.findByRole("button", { name: "Hide: Wallpaper Engine™" }));

    expect(api.connections.hide).toHaveBeenCalledWith({ itemId: "i2" });
    expect(screen.queryByText("Wallpaper Engine™")).toBeNull();
    expect(screen.getByRole("tab", { name: /^Hidden\s*\(1\)$/ })).toBeTruthy();

    api.connections.items.mockResolvedValue(itemsPage([WALLPAPER], { unmatched: 1, hidden: 1 }));
    await user.click(screen.getByRole("tab", { name: /^Hidden\s*\(1\)$/ }));
    await user.click(await screen.findByRole("button", { name: "Unhide: Wallpaper Engine™" }));
    expect(api.connections.unhide).toHaveBeenCalledWith({ itemId: "i2" });
    expect(await screen.findByText("No hidden games.")).toBeTruthy();
  });

  it("come back in place when hiding is refused", async () => {
    const { user } = await open("/connections/unmatched", (fake) => {
      withItems(fake);
      fake.connections.hide.mockRejectedValue(refused());
    });

    await user.click(await screen.findByRole("button", { name: "Hide: Half-Life: Source" }));

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toContain("Half-Life: Source");
    expect(screen.getByRole("tab", { name: /^Not found\s*\(2\)$/ })).toBeTruthy();
  });

  it("say when everything was found", async () => {
    await open("/connections/unmatched", () => undefined);

    expect(await screen.findByText("All games from Steam were found in the catalog.")).toBeTruthy();
  });
});

describe("choosing games in the grid", () => {
  const GAMES = Array.from({ length: 6 }, (_, index) => game(index + 1));
  const withGames = (api: Api) => {
    api.library.list.mockResolvedValue({ items: GAMES, nextCursor: "more" });
    api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 789, unsorted: 789 });
  };

  async function startChoosing(prepare: (api: Api) => void = withGames, view = "grid6") {
    const opened = await open("/?status=unsorted", prepare, view);
    await opened.user.click(await screen.findByRole("button", { name: "Select" }));
    return opened;
  }

  const cover = (name: string) => screen.getByRole("checkbox", { name });
  const bar = () => screen.getByRole("toolbar", { name: "Selected games" });

  it("marks a range with Shift and gives it a status in one request", async () => {
    const { api, user } = await startChoosing((fake) => {
      withGames(fake);
      // Held open, so the screen can be seen before the server answers.
      fake.library.bulkSetStatus.mockReturnValue(new Promise(() => undefined));
    });
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    await user.click(cover("Game 2"));
    await user.keyboard("{Shift>}");
    await user.click(cover("Game 4"));
    await user.keyboard("{/Shift}");

    expect(within(bar()).getByText("3 selected")).toBeTruthy();
    expect(cover("Game 3").getAttribute("aria-checked")).toBe("true");
    expect(cover("Game 5").getAttribute("aria-checked")).toBe("false");

    await user.click(within(bar()).getByRole("button", { name: "Completed" }));

    expect(api.library.bulkSetStatus).toHaveBeenCalledTimes(1);
    expect(api.library.bulkSetStatus).toHaveBeenCalledWith({
      selection: { ids: ["2", "3", "4"] },
      status: "completed",
    });
    // They leave the unsorted filter at once, and choosing goes on with nothing marked.
    expect(screen.queryByRole("checkbox", { name: "Game 3" })).toBeNull();
    expect(within(bar()).getByText("0 selected")).toBeTruthy();
  });

  it("changes every game of the filter, the ones not loaded yet too", async () => {
    const { api, user } = await startChoosing();

    await user.click(within(bar()).getByRole("button", { name: "Select all in filter (789)" }));
    expect(within(bar()).getByText("789 selected")).toBeTruthy();
    await user.click(cover("Game 1"));
    expect(within(bar()).getByText("788 selected")).toBeTruthy();

    await user.click(within(bar()).getByRole("button", { name: "Want" }));

    expect(api.library.bulkSetStatus).toHaveBeenCalledWith({
      selection: { filter: { status: "unsorted" }, except: ["1"] },
      status: "want",
    });
  });

  it("asks before removing, with the number of games", async () => {
    const { api, user } = await startChoosing();
    await user.click(cover("Game 1"));
    await user.click(cover("Game 2"));

    await user.click(within(bar()).getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Remove 2 games from your collection?",
    });
    expect(
      within(dialog).getByText("Imported games won't come back on the next sync."),
    ).toBeTruthy();
    expect(api.library.bulkRemove).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(api.library.bulkRemove).toHaveBeenCalledWith({ selection: { ids: ["1", "2"] } });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("puts the games back when the server refuses the status", async () => {
    const { user } = await startChoosing((api) => {
      withGames(api);
      api.library.bulkSetStatus.mockRejectedValue(refused());
    });
    await user.click(cover("Game 1"));

    await user.click(within(bar()).getByRole("button", { name: "Playing" }));

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(cover("Game 1")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Unsorted\s*789$/ })).toBeTruthy();
  });

  it("works from the keyboard, and Esc gives focus back to Select", async () => {
    const { user } = await startChoosing();

    cover("Game 1").focus();
    await user.keyboard(" ");
    expect(cover("Game 1").getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(cover("Game 3"), { key: " ", shiftKey: true });
    expect(within(bar()).getByText("3 selected")).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("starts afresh on another filter", async () => {
    const { user } = await startChoosing();
    await user.click(cover("Game 1"));

    await user.click(screen.getByRole("link", { name: /^All\s*789$/ }));

    await waitFor(() => {
      expect(within(bar()).getByText("0 selected")).toBeTruthy();
    });
    expect(cover("Game 1").getAttribute("aria-checked")).toBe("false");
  });

  it("sends more than a thousand games in parts, and reloads when a later part fails", async () => {
    const many = Array.from({ length: 1500 }, (_, index) => game(index + 1));
    const { api, user } = await startChoosing((fake) => {
      fake.library.list.mockResolvedValue({ items: many, nextCursor: null });
      fake.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1500, unsorted: 1500 });
      fake.library.bulkSetStatus
        .mockResolvedValueOnce({ changed: 1000 })
        .mockRejectedValueOnce(refused());
    }, "list");
    await user.click(cover("Game 1"));
    fireEvent.click(cover("Game 1500"), { shiftKey: true });
    expect(within(bar()).getByText("1500 selected")).toBeTruthy();
    const loads = api.library.list.mock.calls.length;

    await user.click(within(bar()).getByRole("button", { name: "Completed" }));

    await waitFor(() => {
      expect(api.library.bulkSetStatus).toHaveBeenCalledTimes(2);
    });
    const sizes = api.library.bulkSetStatus.mock.calls.map(
      (call) => (call as unknown as [{ selection: { ids: string[] } }])[0].selection.ids.length,
    );
    expect(sizes).toEqual([1000, 500]);
    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    // The first thousand did change, so the screen asks the server instead of guessing.
    await waitFor(() => {
      expect(api.library.list.mock.calls.length).toBeGreaterThan(loads);
    });
    // Fifteen hundred rows take a while to render in a test DOM.
  }, 20_000);

  it("closes only the status sheet on Esc, and stays choosing", async () => {
    const { user } = await startChoosing();

    await user.click(within(bar()).getByRole("button", { name: "Status" }));
    expect(await screen.findByRole("dialog", { name: "Status" })).toBeTruthy();
    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(bar()).toBeTruthy();
  });

  it("marks rows in the list as well", async () => {
    const { user } = await startChoosing(withGames, "list");

    await user.click(cover("Game 2"));

    expect(within(bar()).getByText("1 selected")).toBeTruthy();
  });
});
