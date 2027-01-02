import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi, MEMBER, NO_GAMES } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";
import { splitRows } from "./search/useGameSearch.js";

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
  coverUrl: `/api/images/covers/${String(id)}`,
  status: "want",
  rating: null,
  minutes: null,
  imported: false,
  services: [],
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

async function open(
  path: string,
  prepare: (api: Api) => void,
  view: object | null = { view: "list", showNames: false, diaryView: "feed" },
) {
  const api = createFakeApi({ user: ADMIN });
  prepare(api);
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  // The list says a game's status in words, which these tests watch change.
  if (view) queryClient.setQueryData(["library", "view"], view);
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

  it("leads to search with the cursor already in the field", async () => {
    const { user, router } = await open("/", () => undefined);

    await user.click(await screen.findByRole("link", { name: "Find your first game" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/search");
    });
    await waitFor(() => {
      expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
      expect((document.activeElement as HTMLInputElement).type).toBe("search");
    });
  });

  it("doesn't take the cursor to the field again on coming back", async () => {
    const { user, router, history } = await open("/", () => undefined);
    await user.click(await screen.findByRole("link", { name: "Find your first game" }));
    await waitFor(() => {
      expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
    });

    await act(() => router.navigate({ to: "/connections" }));
    (document.activeElement as HTMLElement).blur();
    act(() => {
      history.back();
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/search");
    });
    await screen.findByRole("heading", { name: "Search" });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the list", () => {
  it("shows the rating as stars and the status in words", async () => {
    await open(
      "/",
      withGames([
        game(1, { name: "Hades", rating: 7, status: "completed" }),
        game(2, { name: "Celeste", status: "playing" }),
      ]),
    );

    expect(await screen.findByRole("img", { name: "3.5 of 5" })).toBeTruthy();
    expect(caption("Celeste")).toContain("Playing");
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

  it("orders by play time, right after the rating", async () => {
    const { api, history, user } = await open("/", withGames([game(1)]));

    await user.click(await screen.findByRole("button", { name: /^Sort order/ }));
    const options = screen.getAllByRole("button").map(({ textContent }) => textContent);
    expect(options.indexOf("Play time")).toBe(options.indexOf("Rating") + 1);
    await user.click(screen.getByRole("button", { name: "Play time" }));

    await waitFor(() => {
      expect(history.location.search).toBe("?sort=playtime");
    });
    expect(api.library.list).toHaveBeenCalledWith(expect.objectContaining({ sort: "playtime" }));
    expect(await screen.findByRole("button", { name: "Sort order: Play time" })).toBeTruthy();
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

describe("a status changed under a filter", () => {
  const unsorted = (api: Api) => {
    withGames([game(1, { status: "unsorted" })], counts({ all: 1, unsorted: 1 }))(api);
  };
  const grid = { view: "grid6", showNames: false, diaryView: "feed" };
  const coverCaption = (name: string) =>
    screen.getByRole("link", { name }).closest("li")?.textContent ?? "";

  it("keeps the game in place and writes its new status under the cover", async () => {
    const { user } = await open("/?status=unsorted", unsorted, grid);
    const button = await quickButton("Game 1");
    expect(coverCaption("Game 1")).not.toContain("Unsorted");

    await user.click(button);
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    await user.keyboard("{Escape}");

    expect(screen.getByRole("link", { name: "Game 1" })).toBeTruthy();
    expect(coverCaption("Game 1")).toContain("Want");
  });

  it("takes the status away again when the server refuses", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/?status=unsorted", unsorted, grid);
    api.library.set.mockReturnValue(answer.promise);

    await user.click(await quickButton("Game 1"));
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    await user.keyboard("{Escape}");
    expect(coverCaption("Game 1")).toContain("Want");

    await act(async () => {
      answer.reject(new ORPCError("INTERNAL_SERVER_ERROR"));
      await answer.promise.catch(() => undefined);
    });
    await waitFor(() => {
      expect(coverCaption("Game 1")).not.toContain("Want");
    });
  });

  it("writes no status on the tab with every game", async () => {
    await open("/", withGames([game(1)]), grid);

    await quickButton("Game 1");
    expect(coverCaption("Game 1")).not.toContain("Want");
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

  it("hides the clear button while there is no rating, keeping its place", async () => {
    const { user } = await open("/", withGames([game(1)]));

    await user.click(await quickButton("Game 1"));
    await screen.findByRole("radio", { name: "5 of 5" });

    expect(screen.queryByRole("button", { name: "Clear rating" })).toBeNull();
    expect(screen.getByTitle("Clear rating").style.visibility).toBe("hidden");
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

    await user.click(await screen.findByRole("button", { name: "Add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "1", rating: 8 });
    expect(await screen.findByRole("button", { name: /Completed/ })).toBeTruthy();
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
    await user.click(await screen.findByRole("button", { name: "Add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalled();
    });
    await screen.findByRole("button", { name: /Want/ });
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

describe("the first game added from search", () => {
  it("is in the grid on going back to my games", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({
        games: [{ id: "1", name: "Game 1", releaseYear: 2020, coverUrl: null, entry: null }],
        state: "ok",
      });
    });
    await user.click(await screen.findByRole("link", { name: "Find your first game" }));
    api.library.set.mockResolvedValue(saved("1", { status: "completed", rating: 8 }));
    api.library.counts.mockResolvedValue(counts({ all: 1, completed: 1 }));

    await user.keyboard("game");
    await user.click(await screen.findByRole("button", { name: "Game 1: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Completed" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalledTimes(2);
    });
    api.library.list.mockResolvedValue(page([game(1, { status: "completed", rating: 8 })]));
    const [header] = screen.getAllByRole("navigation", { name: "Main menu" });
    if (!header) throw new Error("No main menu");
    await user.click(within(header).getByRole("link", { name: "My games" }));

    expect(await screen.findByRole("link", { name: "Game 1" })).toBeTruthy();
    expect(screen.queryByText("Nothing here yet")).toBeNull();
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

describe("removing with the current status", () => {
  const chosen = (name: string) => screen.findByRole("radio", { name });
  const withEntry = (note: string) => (api: Api) => {
    withGames([game(1), game(2)])(api);
    api.library.entry.mockResolvedValue(saved("1", { note }));
    api.library.remove.mockResolvedValue({});
  };

  it("removes a game with nothing to lose at once", async () => {
    const { api, user } = await open("/", withEntry(""));

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await waitFor(() => {
      expect(api.library.remove).toHaveBeenCalledWith({ gameId: "1" });
    });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Game 1" })).toBeNull();
    });
  });

  it("also works with the space bar", async () => {
    const { api, user } = await open("/", withEntry(""));

    await user.click(await quickButton("Game 1"));
    (await chosen("Want")).focus();
    await user.keyboard(" ");

    await waitFor(() => {
      expect(api.library.remove).toHaveBeenCalledWith({ gameId: "1" });
    });
  });

  it("doesn't remove when another status is chosen", async () => {
    const { api, user } = await open("/", (fake) => {
      withEntry("")(fake);
      fake.library.set.mockResolvedValue(saved("1", { status: "playing" }));
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Playing"));

    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalled();
    });
    expect(api.library.remove).not.toHaveBeenCalled();
  });

  it("offers a game as new again once it has left the collection", async () => {
    const { user } = await open("/search?q=hades", (fake) => {
      withEntry("")(fake);
      fake.library.list.mockResolvedValue(page([]));
      fake.catalog.search.mockResolvedValue({
        games: [{ ...game(1), id: "1", entry: { status: "want", rating: null } }],
        state: "ok",
      });
    });
    await screen.findByText("In my games");

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await screen.findByText("New games");
    expect(screen.queryByText("In my games")).toBeNull();
  });

  it("asks first when there is a note, and Cancel keeps the game", async () => {
    const { api, user } = await open("/", withEntry("Great ending"));

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await screen.findByRole("dialog", { name: "Remove “Game 1” from your games?" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(api.library.remove).not.toHaveBeenCalled();
    screen.getByRole("link", { name: "Game 1" });
  });

  it("asks first when there is a rating, without asking the server", async () => {
    const { api, user } = await open("/", (fake) => {
      withGames([game(1, { rating: 7 })])(fake);
      fake.library.remove.mockResolvedValue({});
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(api.library.remove).toHaveBeenCalledWith({ gameId: "1" });
    });
    expect(api.library.entry).not.toHaveBeenCalled();
  });

  it("asks when the server knows of a rating the card doesn't", async () => {
    const { api, user } = await open("/", (fake) => {
      withGames([game(1)])(fake);
      fake.library.entry.mockResolvedValue(saved("1", { rating: 7 }));
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await screen.findByRole("dialog", { name: /Remove/ });
    expect(api.library.remove).not.toHaveBeenCalled();
  });

  it("removes once however often the status is pressed while waiting", async () => {
    const answer = deferred<unknown>();
    const { api, user } = await open("/", (fake) => {
      withGames([game(1)])(fake);
      fake.library.entry.mockReturnValue(answer.promise);
      fake.library.remove.mockResolvedValue({});
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));
    await user.click(await chosen("Want"));
    await act(async () => {
      answer.resolve(saved("1", {}));
      await answer.promise;
    });

    await waitFor(() => {
      expect(api.library.remove).toHaveBeenCalledTimes(1);
    });
  });

  it("asks when the server can't say whether there is a note", async () => {
    const { user } = await open("/", (fake) => {
      withGames([game(1)])(fake);
      fake.library.entry.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await screen.findByRole("dialog", { name: /Remove/ });
  });

  it("brings the game back when the server refuses", async () => {
    const { user } = await open("/", (fake) => {
      withEntry("")(fake);
      fake.library.remove.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
    });

    await user.click(await quickButton("Game 1"));
    await user.click(await chosen("Want"));

    await screen.findByText("Not saved. Try again");
    await screen.findByRole("link", { name: "Game 1" });
  });
});

describe("search", () => {
  const found = (id: number, name = `New ${String(id)}`) => ({
    id: String(id),
    name,
    releaseYear: 2020,
    coverUrl: null,
    entry: null,
  });
  const field = () => screen.getByRole("combobox", { name: "Find or add a game" });

  async function typeSearch(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.click(field());
    await user.keyboard(text);
  }

  it("shows own games above new ones and asks once for quick typing", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.library.list.mockResolvedValue(page([game(1, { name: "Hades" })]));
      fake.catalog.search.mockResolvedValue({
        games: [found(1, "Hades"), found(2, "Hades II")],
        state: "ok",
      });
    });
    api.library.list.mockClear();

    await typeSearch(user, "hades");

    await screen.findByText("Hades II");
    const rows = screen.getAllByRole("row");
    expect(rows[0]?.textContent).toContain("Hades");
    expect(rows[1]?.textContent).toContain("Hades II");
    expect(screen.getAllByText("Hades")).toHaveLength(1);
    expect(api.catalog.search).toHaveBeenCalledTimes(1);
    expect(api.library.list).toHaveBeenCalledTimes(1);
  });

  it("files an own game the catalog found under another name with own games", async () => {
    const { user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({
        games: [{ ...found(1, "The Witcher 3"), entry: { status: "dropped", rating: null } }],
        state: "ok",
      });
    });

    await typeSearch(user, "geralt");

    await screen.findByRole("row", { name: /The Witcher 3/ });
    await screen.findByText("In my games");
    expect(screen.queryByText("New games")).toBeNull();
    expect(screen.queryByRole("button", { name: /add to my games/ })).toBeNull();
  });

  it("shows a failure of the catalog request under own games in the list", async () => {
    const { user } = await open("/", (fake) => {
      fake.library.list.mockResolvedValue(page([game(1, { name: "Hades" })]));
      fake.catalog.search.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
    });

    await typeSearch(user, "hades");

    await screen.findByText("Catalog unavailable", { selector: "[role=gridcell]" });
    screen.getByRole("row", { name: /Hades/ });
  });

  it("points to the keys in the list when the catalog isn't set up", async () => {
    const { user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [], state: "unconfigured" });
    });

    await typeSearch(user, "hades");

    await screen.findByRole("link", { name: "Set it up" });
  });

  it("names each result and its year on the results page", async () => {
    await open("/search?q=celeste", (fake) => {
      fake.library.list.mockResolvedValue(page([]));
      fake.catalog.search.mockResolvedValue({
        games: [
          {
            ...found(1, "Celeste"),
            coverUrl: "/api/images/covers/1",
            releaseYear: 2018,
            entry: { status: "completed", rating: 9 },
          },
          { ...found(2, "Celeste"), coverUrl: "/api/images/covers/2", releaseYear: 2023 },
        ],
        state: "ok",
      });
    });

    const [own, other] = await screen.findAllByRole("listitem");
    if (!own || !other) throw new Error("expected two results");
    expect(own.textContent).toBe("Celeste2018");
    within(own).getByRole("img", { name: "4.5 of 5" });
    expect(other.textContent).toBe("Celeste2023");
  });

  it("keeps new games and offers to try again when own games fail", async () => {
    const { api, user } = await open("/search?q=hades", (fake) => {
      fake.library.list.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    });

    await screen.findByRole("link", { name: "New 2" });
    await screen.findByText("Couldn't load your games");
    api.library.list.mockResolvedValue(page([game(1, { name: "Hades" })]));
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("link", { name: "Hades" });
  });

  it("takes off the rating of a game just rated from its row", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValueOnce(saved("2", { status: "completed", rating: 8 }));
      fake.library.set.mockResolvedValueOnce(saved("2", { status: "completed", rating: null }));
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    await waitFor(() => {
      expect(api.library.set).toHaveBeenLastCalledWith({ gameId: "2", rating: null });
    });
    await screen.findByRole("row", { name: /New 2.*Completed/ });
  });

  it("still says so when the panel closed before the server refused", async () => {
    const refusal = deferred<unknown>();
    const { user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockReturnValue(refusal.promise);
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.keyboard("{Escape}");
    await act(async () => {
      refusal.reject(new ORPCError("INTERNAL_SERVER_ERROR"));
      await refusal.promise.catch(() => undefined);
    });

    await screen.findByText("Not saved. Try again");
  });

  it("doesn't offer a game as new after it was added, once the list reopens", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "playing" }));
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("radio", { name: "Playing" })).toBeNull();
    });
    await user.keyboard("{Escape}");
    api.catalog.search.mockResolvedValue({
      games: [{ ...found(2), entry: { status: "playing", rating: null } }],
      state: "ok",
    });
    await user.click(field());

    await screen.findByRole("row", { name: /New 2.*Playing/ });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /add to my games/ })).toBeNull();
    });
  });

  it("shows a skeleton while looking for more after finding nothing", async () => {
    const { api, user } = await open("/", () => undefined);
    await typeSearch(user, "zz");
    await screen.findByText("Nothing found");
    api.catalog.search.mockReturnValue(new Promise(() => undefined));

    await user.keyboard("q");

    await waitFor(() => {
      expect(document.querySelector("[aria-hidden=true] > div")).not.toBeNull();
    });
  });

  it("counts the results in Russian", async () => {
    await setLanguage("ru");
    await open("/search?q=hades", (fake) => {
      fake.catalog.search.mockResolvedValue({
        games: [1, 2, 3, 4, 5].map((id) => found(id)),
        state: "ok",
      });
    });

    await screen.findByText(
      (ru.search as Record<string, string>).found_many?.replace("{{count}}", "5") ?? "",
    );
  });

  it("keeps room for new games without leaving rows empty", () => {
    expect(splitRows(6, 6)).toEqual({ ownRows: 4, newRows: 4 });
    expect(splitRows(6, 1)).toEqual({ ownRows: 6, newRows: 1 });
    expect(splitRows(12, 0)).toEqual({ ownRows: 8, newRows: 0 });
    expect(splitRows(0, 30)).toEqual({ ownRows: 0, newRows: 8 });
  });

  it("adds a new game from its row and stays on the screen", async () => {
    const { api, history, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "playing" }));
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "2", status: "playing" });
    await screen.findByRole("gridcell", { name: /Playing/ });
    expect(history.location.pathname).toBe("/");
  });

  it("puts a game added from the header into the open grid", async () => {
    const { api, user } = await open("/", (fake) => {
      withGames([game(1)])(fake);
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "want" }));
    });
    await screen.findByRole("link", { name: "Game 1" });
    api.library.list.mockImplementation((input?: { q?: string }) =>
      Promise.resolve(page(input?.q ? [] : [game(2), game(1)])),
    );

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Want" }));

    await screen.findByRole("link", { name: "Game 2" });
  });

  it("loads the grid again when a rating interrupts loading it", async () => {
    const stopped = deferred<unknown>();
    const { api, user } = await open("/", (fake) => {
      withGames([game(1)])(fake);
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "want" }));
    });
    await screen.findByRole("link", { name: "Game 1" });
    api.library.list.mockImplementation((input?: { q?: string }) =>
      input?.q ? Promise.resolve(page([])) : stopped.promise,
    );

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Want" }));
    await waitFor(() => {
      expect(api.library.list).toHaveBeenCalledTimes(3);
    });
    api.library.list.mockResolvedValue(page([game(2), game(1)]));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    await screen.findByRole("link", { name: "Game 2" });
  });

  it("leaves a game added on the results where it is", async () => {
    const { api, user } = await open("/search?q=new", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "want" }));
    });
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    api.library.list.mockClear();

    await user.click(await screen.findByRole("radio", { name: "Want" }));

    await waitFor(() => {
      expect(api.library.set).toHaveBeenCalledTimes(1);
    });
    await screen.findByText("New games");
    expect(api.library.list).not.toHaveBeenCalled();
  });

  it("takes back the row when the server refuses", async () => {
    const { user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "Playing" }));

    await screen.findByText("Not saved. Try again");
    screen.getByRole("button", { name: "New 2: add to my games" });
  });

  it("goes to the results on Enter without a chosen row", async () => {
    const { history, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    });
    await typeSearch(user, "new");
    await screen.findByRole("row", { name: /New 2/ });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(history.location.href).toBe("/search?q=new");
    });
  });

  it("opens a game with the arrow keys and empties the field", async () => {
    const { history, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    });
    await typeSearch(user, "new");
    await screen.findByRole("row", { name: /New 2/ });
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    await user.keyboard("{ArrowDown}");
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(history.location.pathname).toBe("/games/2");
    });
    expect((field() as HTMLInputElement).value).toBe("");
  });

  it("closes the list on Esc and keeps the text and the focus", async () => {
    const { user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    });
    await typeSearch(user, "new");
    await screen.findByRole("row", { name: /New 2/ });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("row", { name: /New 2/ })).toBeNull();
    });
    expect((field() as HTMLInputElement).value).toBe("new");
    expect(document.activeElement).toBe(field());
  });

  it("tells a screen reader why the results are empty", async () => {
    await open("/search?q=hades", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [], state: "unavailable" });
    });

    await screen.findByText("0 games found. Catalog unavailable");
  });

  it("puts back on the results a game the server refused to remove", async () => {
    const { user } = await open("/search?q=hades", (fake) => {
      fake.library.list.mockResolvedValue(page([game(1, { name: "Hades" })]));
      fake.library.entry.mockResolvedValue(saved("1", {}));
      fake.library.remove.mockRejectedValue(new ORPCError("INTERNAL_SERVER_ERROR"));
      fake.catalog.search.mockResolvedValue({ games: [], state: "unavailable" });
    });

    await user.click(await quickButton("Hades"));
    await user.click(await screen.findByRole("radio", { name: "Want" }));

    await screen.findByText("Not saved. Try again");
    await screen.findByRole("link", { name: "Hades" });
  });

  it("keeps own games when the catalog is down and offers to try again", async () => {
    const { api, user } = await open("/search?q=hades", (fake) => {
      fake.library.list.mockResolvedValue(page([game(1, { name: "Hades" })]));
      fake.catalog.search.mockResolvedValue({ games: [], state: "unavailable" });
    });
    await screen.findByRole("link", { name: "Hades" });
    await screen.findByText("Catalog unavailable");
    api.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("link", { name: "New 2" });
  });

  it("points an admin to the keys and tells a member who sets them", async () => {
    await open("/search?q=hades", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [], state: "unconfigured" });
    });
    const link = await screen.findByRole("link", { name: "Set it up" });
    expect(link.getAttribute("href")).toBe("/settings/keys");
  });

  it("tells a member who sets the catalog up", async () => {
    await open("/search?q=hades", (fake) => {
      fake.auth.state.mockResolvedValue({ setup: "done", user: MEMBER });
      fake.catalog.search.mockResolvedValue({ games: [], state: "unconfigured" });
    });
    await screen.findByText(/An admin sets it up/);
    expect(screen.queryByRole("link", { name: "Set it up" })).toBeNull();
  });

  it("rates a new game from its row without choosing a status", async () => {
    const { api, user } = await open("/", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
      fake.library.set.mockResolvedValue(saved("2", { status: "completed", rating: 8 }));
    });

    await typeSearch(user, "new");
    await user.click(await screen.findByRole("button", { name: "New 2: add to my games" }));
    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "2", rating: 8 });
    await screen.findByRole("img", { name: "4 of 5" });
  });

  it("changes the results of the search screen without a new history entry", async () => {
    const { api, history, user } = await open("/search?q=old", (fake) => {
      fake.catalog.search.mockResolvedValue({ games: [found(2)], state: "ok" });
    });
    await screen.findByRole("link", { name: "New 2" });
    const entries = history.length;

    await user.click(field());
    await user.keyboard("er");

    await waitFor(() => {
      expect(history.location.href).toBe("/search?q=older");
    });
    expect(history.length).toBe(entries);
    expect(api.catalog.search).toHaveBeenLastCalledWith({ q: "older", limit: 30 });
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("credits the data source under the results", async () => {
    await open("/search?q=hades", () => undefined);
    await screen.findByRole("link", { name: "IGDB" });
  });

  it("asks for a title without a query", async () => {
    await open("/search", () => undefined);
    await screen.findByRole("link", { name: "IGDB" });
    await screen.findByText("Enter a game title");
  });
});

describe("how the collection is shown", () => {
  const grid = { view: "grid6", showNames: false, diaryView: "feed" };

  const FROM_SERVICES = [
    game(1, { services: ["steam", "epic"] }),
    game(2, { services: ["psn"], releaseYear: null }),
    game(3),
  ];

  it("names the services on the line of the year in the list", async () => {
    await open("/", withGames(FROM_SERVICES));

    await screen.findByRole("link", { name: "Game 1" });
    expect(caption("Game 1")).toContain("2020 · In my services: Steam · Epic\u00a0Games");
    expect(caption("Game 2")).toContain("Game 2In my services: PlayStation");
    expect(caption("Game 3")).not.toContain("In my services");
  });

  it("names no services under the covers", async () => {
    await open("/", withGames(FROM_SERVICES), grid);

    await screen.findByRole("link", { name: "Game 1" });
    expect(caption("Game 1")).not.toContain("Steam");
  });
  const games = [game(1, { name: "Hades", rating: 7 }), game(2, { name: "Celeste" })];

  it("shows only the rating under a cover", async () => {
    await open("/", withGames(games), grid);
    await screen.findByRole("link", { name: "Hades" });

    expect(caption("Hades")).not.toContain("Want");
    expect(screen.getByRole("img", { name: "3.5 of 5" })).toBeTruthy();
    expect(caption("Celeste")).toBe("");
  });

  it("adds titles when asked, and keeps the choice on the server", async () => {
    const { api, user } = await open("/", withGames(games), grid);
    await screen.findByRole("link", { name: "Hades" });
    expect(screen.queryByText("Celeste")).toBeNull();
    api.library.setView.mockResolvedValue({ view: "grid6", showNames: true, diaryView: "feed" });

    await user.click(screen.getByRole("button", { name: "Titles" }));

    expect(screen.getByText("Celeste")).toBeTruthy();
    expect(api.library.setView).toHaveBeenCalledWith({ showNames: true });
  });

  it("changes to the list at once and takes it back when refused", async () => {
    const { api, user } = await open("/", withGames(games), grid);
    await screen.findByRole("link", { name: "Hades" });
    const refused = deferred<never>();
    api.library.setView.mockReturnValueOnce(refused.promise);

    await user.click(screen.getByRole("button", { name: "List" }));
    expect(caption("Hades")).toContain("Want");

    await act(async () => {
      refused.reject(new Error("down"));
      await refused.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "6 per row" }).ariaPressed).toBe("true");
    });
    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
  });

  it("takes the list back even when the choice could never be read", async () => {
    const { api, user } = await open(
      "/",
      (fake) => {
        withGames(games)(fake);
        fake.library.view.mockRejectedValue(new Error("down"));
        fake.library.setView.mockRejectedValue(new Error("down"));
      },
      null,
    );
    await screen.findByRole("link", { name: "Hades" });

    await user.click(screen.getByRole("button", { name: "List" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "6 per row" }).ariaPressed).toBe("true");
    });
    expect(api.library.setView).toHaveBeenCalled();
  });

  it("keeps the row size from a computer when a phone goes back to the grid", async () => {
    const { api, user } = await open("/", withGames(games), {
      view: "grid5",
      showNames: false,
      diaryView: "feed",
    });
    await screen.findByRole("link", { name: "Hades" });

    await user.click(screen.getByRole("button", { name: "Grid" }));

    expect(api.library.setView).not.toHaveBeenCalled();
  });

  it("has no titles switch in the list, which always shows them", async () => {
    await open("/", withGames(games));
    await screen.findByRole("link", { name: "Hades" });

    expect(screen.queryByRole("button", { name: "Titles" })).toBeNull();
  });
});

describe("the game at the top of the home screen", () => {
  const games = [game(1, { name: "Hades" })];
  const spotlight = {
    gameId: "1",
    name: "Hades",
    backgroundUrl: "/api/images/backgrounds/bg1",
    logoUrl: null,
  };

  it("links to the game being played", async () => {
    await open("/", (api) => {
      withGames(games)(api);
      api.library.spotlight.mockResolvedValue(spotlight);
    });

    const link = await screen.findByRole("link", { name: /Now playing/ });

    expect(link.getAttribute("href")).toBe("/games/1");
  });

  it("isn't there without such a game, and the page keeps its title", async () => {
    await open("/", withGames(games));

    expect(await screen.findByRole("heading", { name: "My games" })).toBeTruthy();
    expect(screen.queryByText("Now playing")).toBeNull();
  });

  it("still lists the games when it fails", async () => {
    await open("/", (api) => {
      withGames(games)(api);
      api.library.spotlight.mockRejectedValue(new Error("down"));
    });

    expect(await screen.findByRole("link", { name: "Hades" })).toBeTruthy();
  });
});
