import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi, NO_GAMES } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

interface Item {
  gameId: string;
  name: string;
  releaseYear: number | null;
  coverUrl: string | null;
  status: string;
  rating: number | null;
}

const game = (id: number, fields: Partial<Item> = {}): Item => ({
  gameId: String(id),
  name: `Game ${String(id)}`,
  releaseYear: 2020,
  coverUrl: `/api/images/covers/${String(id)}`,
  status: "want",
  rating: null,
  ...fields,
});

const page = (items: Item[], nextCursor: string | null = null) => ({ items, nextCursor });
const counts = (fields: Partial<typeof NO_GAMES>) => ({ ...NO_GAMES, ...fields });

function saved(gameId: string, fields: object) {
  return {
    gameId,
    status: "want",
    rating: null,
    note: "",
    addedAt: "2026-11-06T10:00:00.000Z",
    updatedAt: "2026-11-06T10:00:00.000Z",
    ...fields,
  };
}

/** A request held open, so that a test can look at the screen before the server answers. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

type Api = ReturnType<typeof createFakeApi>;

async function open(path: string, prepare: (api: Api) => void) {
  const api = createFakeApi({ user: ADMIN });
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
  return { api, history, router, queryClient, user: userEvent.setup() };
}

function withGames(items: Item[], total = counts({ all: items.length, want: items.length })) {
  return (api: Api) => {
    api.library.list.mockResolvedValue(page(items));
    api.library.counts.mockResolvedValue(total);
  };
}

const tabs = () => screen.findByRole("navigation", { name: "Filter by status" });
const tab = async (name: RegExp) => within(await tabs()).findByRole("link", { name });
const quickButton = (name: string) =>
  screen.findByRole("button", { name: `${name}: status and rating` });
const caption = (name: string) =>
  screen.getByRole("link", { name }).closest("li")?.textContent ?? "";

/** Fires the marker near the end of the list, which a browser does on scrolling. */
function trackScrolling() {
  const reach: (() => void)[] = [];
  window.IntersectionObserver = class {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe = vi.fn(() => {
      reach.push(() => {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      });
    });
    disconnect = vi.fn();
  } as unknown as typeof IntersectionObserver;
  return () => {
    act(() => {
      reach.at(-1)?.();
    });
  };
}

const originalObserver = window.IntersectionObserver;

beforeEach(() => setLanguage("en"));

afterEach(() => {
  window.IntersectionObserver = originalObserver;
});

describe("the home screen with no games", () => {
  it("offers the two equal ways in and nothing else", async () => {
    await open("/", () => undefined);

    expect(await screen.findByRole("link", { name: "Connect your library" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Find your first game" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Filter by status" })).toBeNull();
  });
});

describe("the list", () => {
  it("shows games with the rating as stars, otherwise the status", async () => {
    await open(
      "/",
      withGames([
        game(1, { name: "Hades", rating: 7, status: "completed" }),
        game(2, { name: "Celeste", status: "playing" }),
      ]),
    );

    expect(await screen.findByRole("img", { name: "3.5 of 5" })).toBeTruthy();
    expect(caption("Celeste")).toContain("Playing");
    expect(caption("Hades")).not.toContain("Completed");
  });

  it("writes the rating with a comma in Russian", async () => {
    await setLanguage("ru");
    await open("/", withGames([game(1, { rating: 7 })]));

    const name = ru.library.ratingValue.replace("{{value}}", "3,5");
    expect(await screen.findByRole("img", { name })).toBeTruthy();
  });

  it("shows the name in place of a missing cover", async () => {
    const name = "A".repeat(80);
    await open("/", withGames([game(1, { name, coverUrl: null })]));

    expect(await screen.findByText(name)).toBeTruthy();
  });

  it("explains a list that failed and loads it again on request", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.library.list.mockRejectedValue(new Error("Down"));
      fake.library.counts.mockResolvedValue(counts({ all: 1, want: 1 }));
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load your games");
    expect(screen.getByRole("banner")).toBeTruthy();

    api.library.list.mockResolvedValue(page([game(1)]));
    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: "Game 1" })).toBeTruthy();
  });
});

describe("the address", () => {
  it("records the chosen filter", async () => {
    const { history, api, user } = await open("/", withGames([game(1)]));

    await user.click(await tab(/^Want/));

    await waitFor(() => {
      expect(history.location.search).toBe("?status=want");
    });
    expect(api.library.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "want", sort: "recent" }),
    );
    expect((await tab(/^Want/)).getAttribute("aria-current")).toBe("page");
  });

  it("opens the same filter and order from a link", async () => {
    const { api } = await open("/?status=want&sort=name", withGames([game(1)]));

    expect((await tab(/^Want/)).getAttribute("aria-current")).toBe("page");
    expect(api.library.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "want", sort: "name" }),
    );
    expect(await screen.findByRole("button", { name: "Sort order: Title" })).toBeTruthy();
  });

  it("records the chosen order, and leaves the default out", async () => {
    const { history, user } = await open("/?status=want", withGames([game(1)]));

    await user.click(await screen.findByRole("button", { name: /^Sort order/ }));
    await user.click(await screen.findByRole("button", { name: "Title" }));
    await waitFor(() => {
      expect(history.location.search).toBe("?status=want&sort=name");
    });

    await user.click(await screen.findByRole("button", { name: /^Sort order/ }));
    await user.click(await screen.findByRole("button", { name: "Recently changed" }));
    await waitFor(() => {
      expect(history.location.search).toBe("?status=want");
    });
  });

  it("shows the default view for values it doesn't know", async () => {
    const { api } = await open("/?status=nope&sort=nope", withGames([game(1)]));

    expect((await tab(/^All/)).getAttribute("aria-current")).toBe("page");
    expect(api.library.list).toHaveBeenCalledWith(expect.objectContaining({ sort: "recent" }));
    expect(api.library.list).not.toHaveBeenCalledWith(expect.objectContaining({ status: "nope" }));
  });

  it("says when a filter is empty and leads back to all games", async () => {
    const { user } = await open("/?status=dropped", (api) => {
      api.library.list.mockResolvedValue(page([]));
      api.library.counts.mockResolvedValue(counts({ all: 3, want: 3 }));
    });

    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "All games" }));
  });
});

describe("the unsorted filter", () => {
  it("stays hidden without unsorted games", async () => {
    await open("/", withGames([game(1)]));

    await tabs();
    expect(screen.queryByRole("link", { name: /^Unsorted/ })).toBeNull();
  });

  it("appears with one unsorted game", async () => {
    await open("/", withGames([game(1, { status: "unsorted" })], counts({ all: 1, unsorted: 1 })));

    expect((await tab(/^Unsorted/)).textContent).toBe("Unsorted 1");
  });

  it("stays open after the last unsorted game is sorted", async () => {
    const { api, user } = await open(
      "/?status=unsorted",
      withGames([game(1, { status: "unsorted" })], counts({ all: 1, unsorted: 1 })),
    );
    api.library.set.mockResolvedValue(saved("1", { status: "want" }));
    api.library.counts.mockResolvedValue(counts({ all: 1, want: 1 }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Want" }));

    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalled();
    });
    expect(await tab(/^Unsorted/)).toBeTruthy();
  });

  it("lists unsorted in the panel only while it is the current status", async () => {
    const { user } = await open(
      "/",
      withGames(
        [game(1, { status: "unsorted" }), game(2, { status: "want" })],
        counts({ all: 2, unsorted: 1, want: 1 }),
      ),
    );

    await user.click(await quickButton("Game 2"));
    expect(screen.queryByRole("radio", { name: "Unsorted" })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(await quickButton("Game 1"));
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: "Unsorted" })).checked).toBe(
      true,
    );
  });
});

describe("the quick panel", () => {
  it("opens without leaving the list", async () => {
    const { history, user } = await open("/", withGames([game(1)]));

    await user.click(await quickButton("Game 1"));

    expect(await screen.findByRole("radiogroup", { name: "Status" })).toBeTruthy();
    expect(history.location.pathname).toBe("/");
  });

  it("shows a new status before the server answers, counts included", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", status: "playing" });
    expect(caption("Game 1")).toContain("Playing");
    expect((await tab(/^Want/)).textContent).toBe("Want 0");
    expect((await tab(/^Playing/)).textContent).toBe("Playing 1");

    await act(async () => {
      answer.resolve(saved("1", { status: "playing" }));
      await answer.promise;
    });
  });

  it("shows a new rating before the server answers, from a half star up", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "3.5 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: 7 });
    expect(screen.getByRole("img", { name: "3.5 of 5" })).toBeTruthy();

    await act(async () => {
      answer.resolve(saved("1", { rating: 7 }));
      await answer.promise;
    });
  });

  it("clears the rating when the same one is chosen again", async () => {
    const { api, user } = await open("/", withGames([game(1, { rating: 7 })]));
    api.library.set.mockResolvedValue(saved("1", { rating: null }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "3.5 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: null });
    await waitFor(() => {
      expect(screen.queryByRole("img", { name: "3.5 of 5" })).toBeNull();
    });
    expect(caption("Game 1")).toContain("Want");
  });

  it("clears the rating with a button, keeping focus in the panel", async () => {
    const { api, user } = await open("/", withGames([game(1, { rating: 7 })]));
    api.library.set.mockResolvedValue(saved("1", { rating: null }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("button", { name: "Clear rating" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: null });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("0.5 of 5");
  });

  it("stays open after a choice, so that status and rating go in one visit", async () => {
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set
      .mockResolvedValueOnce(saved("1", { status: "completed" }))
      .mockResolvedValueOnce(saved("1", { status: "completed", rating: 10 }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Completed" }));
    await user.click(await screen.findByRole("radio", { name: "5 of 5" }));

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "5 of 5" })).toBeTruthy();
    });
    expect(screen.getByRole("radiogroup", { name: "Status" })).toBeTruthy();
  });

  it("takes the value back and says so when the server refuses", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    expect(caption("Game 1")).toContain("Playing");

    await act(async () => {
      answer.reject(new Error("Down"));
      await answer.promise.catch(() => undefined);
    });

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(caption("Game 1")).toContain("Want");
    expect((await tab(/^Want/)).textContent).toBe("Want 1");
  });

  it("says so on the screen when the panel closed before the refusal", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("radiogroup", { name: "Status" })).toBeNull();
    });

    await act(async () => {
      answer.reject(new Error("Down"));
      await answer.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Not saved. Try again");
    });
    expect(caption("Game 1")).toContain("Want");
  });

  it("falls back to what the server last agreed to when a later change is refused", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.click(await screen.findByRole("radio", { name: "Dropped" }));
    expect(api.library.set).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve(saved("1", { status: "playing" }));
      await first.promise;
    });
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalledTimes(2);
    });
    api.library.counts.mockResolvedValue(counts({ all: 1, playing: 1 }));
    await act(async () => {
      second.reject(new Error("Down"));
      await second.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(caption("Game 1")).toContain("Playing");
    });
    expect((await tab(/^Playing/)).textContent).toBe("Playing 1");
  });

  it("reports a refused change even if a later one went through", async () => {
    const first = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(saved("1", { rating: 8 }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));
    await act(async () => {
      first.reject(new Error("Down"));
      await first.promise.catch(() => undefined);
    });

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText("Not saved. Try again")).toBeTruthy();
  });

  it("stops showing a cleared rating while the pointer still rests on it", async () => {
    const { api, user } = await open("/", withGames([game(1, { rating: 7 })]));
    api.library.set.mockResolvedValue(saved("1", { rating: null }));

    await user.click(await quickButton("Game 1"));
    const star = await screen.findByRole("radio", { name: "3.5 of 5" });
    await user.hover(star);
    await user.click(star);

    await waitFor(() => {
      expect((star as HTMLInputElement).checked).toBe(false);
    });
    expect(star.closest("[role=radiogroup]")?.querySelectorAll("svg")).toHaveLength(5);
  });

  it("leaves a changed game in place in a filtered list", async () => {
    const { api, user } = await open(
      "/?status=want",
      withGames([game(1), game(2)], counts({ all: 2, want: 2 })),
    );
    api.library.set.mockResolvedValue(saved("1", { status: "dropped" }));
    api.library.counts.mockResolvedValue(counts({ all: 2, want: 1, dropped: 1 }));
    const loads = api.library.list.mock.calls.length;

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Dropped" }));

    await waitFor(() => {
      expect(caption("Game 1")).toContain("Dropped");
    });
    expect((await tab(/^Want/)).textContent).toBe("Want 1");
    expect(api.library.list).toHaveBeenCalledTimes(loads);
  });

  it("drops a game that left the filter once the filter is loaded again", async () => {
    const { api, user } = await open(
      "/?status=want",
      withGames([game(1), game(2)], counts({ all: 2, want: 2 })),
    );
    api.library.set.mockResolvedValue(saved("1", { status: "dropped" }));

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Dropped" }));
    await waitFor(() => {
      expect(caption("Game 1")).toContain("Dropped");
    });
    await user.keyboard("{Escape}");

    api.library.list.mockResolvedValue(page([game(2)]));
    await user.click(await tab(/^All/));
    await user.click(await tab(/^Want/));

    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Game 1" })).toBeNull();
    });
  });
});

describe("answers that overlap a change", () => {
  it("keeps a change made while the next games were on their way", async () => {
    const reachEnd = trackScrolling();
    const nextPage = deferred<unknown>();
    const { api, user } = await open("/", (fake) => {
      fake.library.list.mockResolvedValueOnce(page([game(1)], "next"));
      fake.library.list.mockReturnValueOnce(nextPage.promise);
      fake.library.list.mockResolvedValue(page([game(2)]));
      fake.library.counts.mockResolvedValue(counts({ all: 2, want: 2 }));
    });
    await screen.findByRole("link", { name: "Game 1" });
    api.library.set.mockResolvedValue(saved("1", { status: "playing" }));

    reachEnd();
    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalled();
    });
    await act(async () => {
      nextPage.resolve(page([game(1), game(2)]));
      await nextPage.promise;
    });

    await waitFor(() => {
      expect(caption("Game 1")).toContain("Playing");
    });
  });

  it("keeps a change made while the open list was reloading", async () => {
    const reload = deferred<unknown>();
    const { api, user } = await open("/?status=want", withGames([game(1)]));
    await screen.findByRole("link", { name: "Game 1" });
    api.library.set.mockResolvedValue(saved("1", { status: "playing" }));
    api.library.list.mockReturnValue(reload.promise);

    await user.click(await tab(/^Want/));
    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await act(async () => {
      reload.resolve(page([game(1)]));
      await reload.promise;
    });

    await waitFor(() => {
      expect(caption("Game 1")).toContain("Playing");
    });
  });
});

describe("a list opened again", () => {
  it("reloads after a trip to another screen", async () => {
    const { api, history } = await open("/", withGames([game(1)]));
    await screen.findByRole("link", { name: "Game 1" });
    api.library.list.mockResolvedValue(page([game(2)]));

    act(() => {
      history.push("/stats");
    });
    await screen.findByRole("heading", { level: 1, name: "Statistics" });
    act(() => {
      history.back();
    });

    expect(await screen.findByRole("link", { name: "Game 2" })).toBeTruthy();
  });

  it("says so when a reload fails, and keeps the games on screen", async () => {
    const { api, history, user } = await open("/", withGames([game(1)]));
    await screen.findByRole("link", { name: "Game 1" });
    api.library.list.mockRejectedValue(new Error("Down"));

    act(() => {
      history.push("/stats");
    });
    await screen.findByRole("heading", { level: 1, name: "Statistics" });
    act(() => {
      history.back();
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load your games");
    expect(screen.getByRole("link", { name: "Game 1" })).toBeTruthy();

    api.library.list.mockResolvedValue(page([game(2)]));
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Game 2" })).toBeTruthy();
  });
});

describe("the game link", () => {
  it("leads to the game's page", async () => {
    const { history, user } = await open("/", withGames([game(1)]));

    await user.click(await screen.findByRole("link", { name: "Game 1" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/games/1");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Hades" })).toBeTruthy();
  });

  it("comes back to a list that didn't load again", async () => {
    const { api, history, user } = await open("/", withGames([game(1)]));
    await user.click(await screen.findByRole("link", { name: "Game 1" }));
    await screen.findByRole("heading", { level: 1, name: "Hades" });
    const loads = api.library.list.mock.calls.length;

    act(() => {
      history.back();
    });

    expect(await screen.findByRole("link", { name: "Game 1" })).toBeTruthy();
    expect(api.library.list).toHaveBeenCalledTimes(loads);
  });
});

describe("a refusal after leaving the screen", () => {
  it("is still reported on the next screen", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", withGames([game(1)]));
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("link", { name: "Game 1" }));
    await screen.findByRole("heading", { level: 1, name: "Hades" });

    await act(async () => {
      answer.reject(new Error("Down"));
      await answer.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Not saved. Try again");
    });
  });
});

describe("the game page", () => {
  it("says the page doesn't exist for an unknown game", async () => {
    await open("/games/nope", (api) => {
      api.catalog.game.mockRejectedValue(new ORPCError("GAME_NOT_FOUND"));
    });

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });

  it("adds a game that isn't in the collection", async () => {
    const { api, user } = await open("/games/1", (fake) => {
      fake.library.set.mockResolvedValue(saved("1", { status: "completed", rating: 8 }));
    });

    await user.click(await screen.findByRole("button", { name: "Hades: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: 8 });
    expect(await screen.findByRole("button", { name: "Hades: status and rating" })).toBeTruthy();
  });
});

describe("coming back after the first game was added", () => {
  async function addFirstGame(reload: Promise<unknown>) {
    const { api, history, user } = await open("/", () => undefined);
    await screen.findByRole("link", { name: "Find your first game" });
    api.library.set.mockResolvedValue(saved("1", { status: "want" }));
    api.library.counts.mockResolvedValue(counts({ all: 1, want: 1 }));
    api.library.list.mockReturnValue(reload);

    act(() => {
      history.push("/games/1");
    });
    await user.click(await screen.findByRole("button", { name: "Hades: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalled();
    });
    await screen.findByRole("button", { name: "Hades: status and rating" });
    act(() => {
      history.back();
    });
    await tabs();
  }

  it("doesn't call the collection empty while the list reloads", async () => {
    const reload = deferred<unknown>();
    await addFirstGame(reload.promise);

    expect(screen.queryByRole("link", { name: "Find your first game" })).toBeNull();
    expect(screen.queryByText("Nothing here yet")).toBeNull();

    await act(async () => {
      reload.resolve(page([game(1)]));
      await reload.promise;
    });
    expect(await screen.findByRole("link", { name: "Game 1" })).toBeTruthy();
  });

  it("offers another try when that reload fails", async () => {
    const reload = deferred<unknown>();
    await addFirstGame(reload.promise);

    await act(async () => {
      reload.reject(new Error("Down"));
      await reload.promise.catch(() => undefined);
    });

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load your games");
  });
});

describe("loading more", () => {
  const firstPage = Array.from({ length: 3 }, (_, index) => game(index + 1));
  const secondPage = [game(3, { rating: 2 }), game(4)];

  function twoPages(api: Api) {
    api.library.list.mockImplementation((input?: never) =>
      Promise.resolve(
        (input as unknown as { cursor?: string } | undefined)?.cursor
          ? page(secondPage)
          : page(firstPage, "next"),
      ),
    );
    api.library.counts.mockResolvedValue(counts({ all: 4, want: 4 }));
  }

  it("asks for the next games near the end, with no repeats", async () => {
    const reachEnd = trackScrolling();
    const { api } = await open("/", twoPages);
    await screen.findByRole("link", { name: "Game 3" });

    reachEnd();

    expect(await screen.findByRole("link", { name: "Game 4" })).toBeTruthy();
    expect(api.library.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "next" }));
    expect(screen.getAllByRole("link", { name: "Game 3" })).toHaveLength(1);
  });

  it("does the same from the keyboard, on reaching the last game", async () => {
    await open("/", twoPages);

    (await screen.findByRole("link", { name: "Game 3" })).focus();

    expect(await screen.findByRole("link", { name: "Game 4" })).toBeTruthy();
  });

  it("offers another try when the next games fail, and keeps what is there", async () => {
    const reachEnd = trackScrolling();
    const { api, user } = await open("/", twoPages);
    await screen.findByRole("link", { name: "Game 3" });
    api.library.list.mockRejectedValueOnce(new Error("Down"));

    reachEnd();

    expect(await screen.findByText("Couldn't load")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Game 1" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Game 4" })).toBeTruthy();
  });

  it("waits for a reload instead of replacing it", async () => {
    const reachEnd = trackScrolling();
    const reload = deferred<unknown>();
    const { api, queryClient, user } = await open("/", twoPages);
    await screen.findByRole("link", { name: "Game 3" });
    api.library.list.mockReturnValue(reload.promise);

    await user.click(await tab(/^All/));
    reachEnd();
    await act(async () => {
      reload.resolve(page(firstPage, "next"));
      await reload.promise;
    });

    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
    });
    const [query] = queryClient.getQueryCache().findAll({ queryKey: ["library", "list"] });
    expect(query?.state.isInvalidated).toBe(false);
  });

  it("stops asking when there is nothing more", async () => {
    const reachEnd = trackScrolling();
    const { api } = await open("/", withGames(firstPage));
    await screen.findByRole("link", { name: "Game 3" });
    const loads = api.library.list.mock.calls.length;

    reachEnd();

    expect(api.library.list).toHaveBeenCalledTimes(loads);
  });
});

describe("from the keyboard", () => {
  it("keeps focus on a tab while the chosen filter loads", async () => {
    const { api, user } = await open("/", withGames([game(1)]));
    const want = await tab(/^Want/);
    api.library.list.mockReturnValue(deferred<unknown>().promise);

    want.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(want.getAttribute("aria-current")).toBe("page");
    });
    expect(document.activeElement).toBe(want);
  });

  it("steps through ratings with the arrows", async () => {
    const { api, user } = await open("/", withGames([game(1, { rating: 2 })]));
    api.library.set.mockResolvedValue(saved("1", { rating: 3 }));

    await user.click(await quickButton("Game 1"));
    (await screen.findByRole("radio", { name: "1 of 5" })).focus();
    await user.keyboard("{ArrowRight}");

    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: 3 });
    });
  });

  it("goes through a game in order and returns to the button", async () => {
    const { user } = await open("/", withGames([game(1)]));
    const link = await screen.findByRole("link", { name: "Game 1" });
    const button = await quickButton("Game 1");

    link.focus();
    await user.tab();
    expect(document.activeElement).toBe(button);

    await user.keyboard("{Enter}");
    const status = await screen.findByRole("radio", { name: "Want" });
    await waitFor(() => {
      expect(document.activeElement).toBe(status);
    });

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });
});
