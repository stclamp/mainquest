import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

// A Russian description, kept as escapes.
const SUMMARY_RU = "\u041f\u0440\u0438\u0432\u0435\u0442.";

const GAME = {
  id: "7",
  name: "Hades",
  releaseYear: 2020,
  coverUrl: "/api/images/covers/co1",
  genres: ["role-playing-rpg", "strange-new-genre"],
  platforms: [
    { slug: "win", name: "PC (Microsoft Windows)" },
    { slug: "switch", name: "Nintendo Switch" },
  ],
  summary: "Defy the god of the dead.",
  summaryLanguage: "en",
  igdbUrl: "https://www.igdb.com/games/hades",
  backgroundUrl: "/api/images/backgrounds/ar1",
  fetchedAt: "2026-11-06T10:00:00.000Z",
};

const ENTRY = {
  gameId: "7",
  status: "playing",
  rating: 7,
  note: "Stuck on the third boss",
  addedAt: "2026-11-06T10:00:00.000Z",
  updatedAt: "2026-11-06T10:00:00.000Z",
  playtime: null,
  trophies: [],
};

type Api = ReturnType<typeof createFakeApi>;

async function open(game: object = GAME, entry: object | null = ENTRY) {
  const api: Api = createFakeApi({ user: ADMIN });
  api.catalog.game.mockResolvedValue({ ...GAME, ...game });
  api.library.entry.mockResolvedValue(entry);
  const history = createMemoryHistory({ initialEntries: ["/games/7"] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("main");
  return { api, router, container, queryClient, user: userEvent.setup() };
}

const noteField = () => screen.findByRole("textbox", { name: "My note" });
const banner = (container: HTMLElement) =>
  container.querySelector('img[src="/api/images/backgrounds/ar1"]');

beforeEach(async () => {
  await setLanguage("en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the page of a game", () => {
  it("shows the game with a visible link to its source", async () => {
    const { container } = await open();

    expect(await screen.findByRole("heading", { level: 1, name: "Hades" })).toBeTruthy();
    expect(screen.getByText("2020 · Role-playing · strange-new-genre")).toBeTruthy();
    expect(screen.getByRole("img", { name: "PC (Microsoft Windows)" })).toBeTruthy();
    expect(screen.getByText("Switch")).toBeTruthy();
    expect(screen.getByText("Defy the god of the dead.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Data: IGDB" }).getAttribute("href")).toBe(
      GAME.igdbUrl,
    );
    expect(banner(container)).toBeTruthy();
  });

  it("names the services of a game never played, without a strip", async () => {
    const bySource = [
      { provider: "steam", minutes: 0 },
      { provider: "epic", minutes: 0 },
    ];
    await open({}, { ...ENTRY, playtime: { minutes: 0, since: null, bySource, fromDiary: false } });

    expect(await screen.findByText("In my services: Steam · Epic Games")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "My progress" })).toBeNull();
  });

  it.each([
    ["added by hand", ENTRY],
    ["outside the collection", null],
  ])("names no services for a game %s", async (_, entry) => {
    await open({}, entry);

    await screen.findByRole("heading", { level: 1, name: "Hades" });
    expect(screen.queryByText(/In my services/u)).toBeNull();
  });

  it("names genres in Russian", async () => {
    await setLanguage("ru");
    await open();

    expect(await screen.findByText(new RegExp(ru.genres["role-playing-rpg"]))).toBeTruthy();
    expect(screen.getByRole("link", { name: ru.game.source })).toBeTruthy();
  });

  it("asks for the description in the interface's language and swaps it in place", async () => {
    await setLanguage("ru");
    const { api } = await open({ summary: SUMMARY_RU, summaryLanguage: "ru" });
    expect(await screen.findByText(SUMMARY_RU)).toBeTruthy();
    expect(api.catalog.game).toHaveBeenCalledWith({ gameId: "7", language: "ru" });

    api.catalog.game.mockResolvedValue(GAME);
    await act(() => setLanguage("en"));

    // The page stays in place while the other text loads.
    expect(screen.getByRole("heading", { level: 1, name: "Hades" })).toBeTruthy();
    expect(await screen.findByText("Defy the god of the dead.")).toBeTruthy();
    expect(api.catalog.game).toHaveBeenLastCalledWith({ gameId: "7", language: "en" });

    await act(() => setLanguage("ru"));
    expect(await screen.findByText(SUMMARY_RU)).toBeTruthy();
  });

  it("marks an English description on a Russian page for screen readers", async () => {
    await setLanguage("ru");
    await open();

    const text = await screen.findByText("Defy the god of the dead.");
    expect(text.getAttribute("lang")).toBe("en");
  });

  it("leaves the language of a description alone when it matches the page", async () => {
    await setLanguage("ru");
    await open({ summary: SUMMARY_RU, summaryLanguage: "ru" });

    const text = await screen.findByText(SUMMARY_RU);
    expect(text.getAttribute("lang")).toBeNull();
  });

  it("leaves no empty blocks for a game with little data", async () => {
    const { container } = await open({
      releaseYear: null,
      genres: [],
      platforms: [],
      summary: null,
      coverUrl: null,
      backgroundUrl: null,
    });

    await screen.findByRole("heading", { level: 1, name: "Hades" });
    expect(banner(container)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    expect(screen.getByRole("link", { name: "Data: IGDB" })).toBeTruthy();
  });

  it("drops the strip when its picture won't load", async () => {
    const { container } = await open();
    await screen.findByRole("heading", { level: 1, name: "Hades" });

    fireEvent.error(banner(container) ?? window);

    expect(banner(container)).toBeNull();
  });

  it("shows the status on its button and rates on the picture", async () => {
    const { api, user } = await open();
    api.library.set.mockResolvedValue({ ...ENTRY, rating: 8 });

    expect(await screen.findByRole("button", { name: "Playing" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "3.5 of 5" })).toHaveProperty("checked", true);

    await user.click(screen.getByRole("radio", { name: "4 of 5" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "7", rating: 8 });
    expect(screen.getByRole("radio", { name: "4 of 5" })).toHaveProperty("checked", true);
  });

  it("takes the rating back when refused", async () => {
    const { api, user } = await open();
    api.library.set.mockRejectedValueOnce(new Error("down"));

    await user.click(await screen.findByRole("radio", { name: "4 of 5" }));

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "3.5 of 5" })).toHaveProperty("checked", true);
  });

  it("uses the logo where there is one, and keeps the heading for readers", async () => {
    const { container } = await open({ logoUrl: "/api/images/logos/lg1" });
    await screen.findByRole("heading", { level: 1, name: "Hades" });
    const logo = container.querySelector('img[src="/api/images/logos/lg1"]');

    expect(logo).toBeTruthy();
    fireEvent.error(logo ?? window);

    expect(container.querySelector('img[src="/api/images/logos/lg1"]')).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Hades" })).toBeTruthy();
  });

  it("gives rare platforms in words and counts what doesn't fit", async () => {
    await open({
      platforms: ["c64", "zxs", "dos"].map((slug) => ({ slug, name: slug.toUpperCase() })),
    });

    expect(await screen.findByText("C64")).toBeTruthy();
    expect(screen.getByText("ZXS")).toBeTruthy();
    expect(screen.getByText("+1").getAttribute("title")).toBe("DOS");
  });

  it("changes the status like the grid does", async () => {
    const { api, user } = await open();
    api.library.set.mockResolvedValue({ ...ENTRY, status: "completed" });

    await user.click(await screen.findByRole("button", { name: /Playing/ }));
    await user.click(await screen.findByRole("radio", { name: "Completed" }));

    expect(api.library.set).toHaveBeenCalledWith({ gameId: "7", status: "completed" });
    await screen.findByRole("button", { name: /Completed/ });
  });

  it("says the page wasn't found for an unknown game", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.catalog.game.mockRejectedValue(new ORPCError("GAME_NOT_FOUND"));
    const history = createMemoryHistory({ initialEntries: ["/games/nope"] });
    const queryClient = new QueryClient();
    const router = createAppRouter({ api, queryClient }, history);
    await act(() => router.load());
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });

  it("offers to try again when the page fails", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.catalog.game.mockRejectedValueOnce(new Error("down")).mockResolvedValue(GAME);
    api.library.entry.mockResolvedValue(ENTRY);
    const history = createMemoryHistory({ initialEntries: ["/games/7"] });
    const queryClient = new QueryClient();
    const router = createAppRouter({ api, queryClient }, history);
    await act(() => router.load());
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Hades" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("opens a long description in full and keeps focus on the page", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(120);
    const { user } = await open();

    await user.click(await screen.findByRole("button", { name: "Show all" }));

    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    expect(document.activeElement?.textContent).toBe(GAME.summary);
  });
});

describe("while the page loads", () => {
  it("holds its place with a skeleton", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.catalog.game.mockReturnValue(new Promise(() => undefined));
    const queryClient = new QueryClient();
    const history = createMemoryHistory({ initialEntries: ["/games/7"] });
    const router = createAppRouter({ api, queryClient }, history);
    await act(() => router.load());
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await screen.findByRole("main");
    expect(container.querySelector('main [aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});

describe("a game outside the collection", () => {
  it("has no note or removal, keeps its background and adds without reloading", async () => {
    const { api, user, container } = await open(GAME, null);
    api.library.set.mockResolvedValue({ ...ENTRY, status: "want", rating: null, note: "" });

    await user.click(await screen.findByRole("button", { name: "Add to my games" }));
    expect(screen.queryByRole("textbox", { name: "My note" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove from my games" })).toBeNull();
    expect(banner(container)).toBeTruthy();

    await user.click(await screen.findByRole("radio", { name: "Want" }));

    await noteField();
    expect(screen.getByRole("button", { name: "Remove from my games" })).toBeTruthy();
    expect(api.catalog.game).toHaveBeenCalledTimes(1);
  });
});

describe("the note", () => {
  it("saves a second after typing stops and says so", async () => {
    const { api, user } = await open();
    const field = await noteField();

    await user.type(field, "!");
    expect(api.library.setNote).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(api.library.setNote).toHaveBeenCalledWith(
          { gameId: "7", note: "Stuck on the third boss!" },
          {},
        );
      },
      { timeout: 1500 },
    );
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("saves on leaving the field", async () => {
    const { api, user } = await open();

    await user.type(await noteField(), "!");
    await user.tab();

    expect(api.library.setNote).toHaveBeenCalledTimes(1);
  });

  it("doesn't save a field left unchanged", async () => {
    const { api, user } = await open();

    await user.click(await noteField());
    await user.tab();

    expect(api.library.setNote).not.toHaveBeenCalled();
  });

  it("saves with a request that outlives the tab when it closes", async () => {
    const { api, user } = await open();

    await user.type(await noteField(), "!");
    fireEvent(window, new Event("pagehide"));

    expect(api.library.setNote).toHaveBeenCalledWith(
      { gameId: "7", note: "Stuck on the third boss!" },
      { context: { keepalive: true } },
    );
  });

  it("saves on moving to another screen", async () => {
    const { api, user, router } = await open();

    await user.type(await noteField(), "!");
    await act(() => router.navigate({ to: "/" }));

    expect(api.library.setNote).toHaveBeenCalledWith(
      { gameId: "7", note: "Stuck on the third boss!" },
      { context: { keepalive: true } },
    );
  });

  it("keeps the text when refused and saves it on trying again", async () => {
    const { api, user } = await open();
    api.library.setNote.mockRejectedValueOnce(new Error("down"));
    const field = await noteField();

    await user.type(field, "!");
    await user.tab();

    expect(await screen.findByText(/Not saved/)).toBeTruthy();
    expect((field as HTMLTextAreaElement).value).toBe("Stuck on the third boss!");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(api.library.setNote).toHaveBeenCalledTimes(2);
  });

  it("keeps focus on the page after trying again, without opening a keyboard", async () => {
    const { api, user } = await open();
    api.library.setNote.mockRejectedValueOnce(new Error("down"));
    const field = await noteField();

    await user.type(field, "!");
    await user.tab();
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    const saved = await screen.findByText("Saved");
    expect(document.activeElement).toBe(saved);
  });

  it("keeps focus on the page when Tab reaches the button and saves on the way", async () => {
    const { api, user } = await open();
    const field = await noteField();
    api.library.setNote.mockRejectedValueOnce(new Error("down"));
    await user.type(field, "!");
    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      },
      { timeout: 1500 },
    );

    await user.tab();

    const saved = await screen.findByText("Saved");
    expect(document.activeElement).toBe(saved);
  });

  it("leaves focus alone when it has moved on before the note saved", async () => {
    const { api, user } = await open();
    const held = Promise.withResolvers<{ updatedAt: string }>();
    api.library.setNote.mockRejectedValueOnce(new Error("down"));
    await user.type(await noteField(), "!");
    await user.tab();
    api.library.setNote.mockReturnValueOnce(held.promise);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    const link = screen.getByRole("link", { name: "Data: IGDB" });
    link.focus();

    await act(async () => {
      held.resolve({ updatedAt: ENTRY.updatedAt });
      await held.promise;
    });

    await screen.findByText("Saved");
    expect(document.activeElement).toBe(link);
  });

  it("keeps quiet about an older text once a newer one is on its way", async () => {
    const { api, user, router } = await open();
    const older = Promise.withResolvers<never>();
    api.library.setNote.mockReturnValueOnce(older.promise);
    await user.type(await noteField(), "!");
    await user.tab();
    await user.type(await noteField(), "?");
    await act(() => router.navigate({ to: "/" }));

    await act(async () => {
      older.reject(new Error("down"));
      await older.promise.catch(() => undefined);
    });

    expect(api.library.setNote).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Not saved. Try again")).toBeNull();
  });

  it("says so when a note over the limit is left behind", async () => {
    const { api, router } = await open();

    fireEvent.change(await noteField(), { target: { value: "a".repeat(10_001) } });
    await act(() => router.navigate({ to: "/" }));

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
    expect(api.library.setNote).not.toHaveBeenCalled();
  });

  it("reports nothing when the field went back to what is stored", async () => {
    const { api, user } = await open();
    const refused = Promise.withResolvers<never>();
    api.library.setNote.mockReturnValueOnce(refused.promise);
    await user.type(await noteField(), "!");
    await user.tab();
    await user.type(await noteField(), "{Backspace}");

    await act(async () => {
      refused.reject(new Error("down"));
      await refused.promise.catch(() => undefined);
    });

    expect(screen.queryByText(/Not saved/)).toBeNull();
  });

  it("keeps the field when a refresh fails while offline", async () => {
    const { api, user, queryClient } = await open();
    const field = await noteField();
    await user.type(field, "!");
    api.library.setNote.mockRejectedValueOnce(new Error("offline"));
    api.library.entry.mockRejectedValue(new Error("offline"));
    await user.tab();
    await screen.findByText(/Not saved/);

    await act(() => queryClient.invalidateQueries({ queryKey: ["library", "entry"] }));

    expect((await noteField()) as HTMLTextAreaElement).toHaveProperty(
      "value",
      "Stuck on the third boss!",
    );
    expect(screen.getByText(/Not saved/)).toBeTruthy();
  });

  it("says so when a note is refused after leaving the page", async () => {
    const { api, user, router } = await open();
    api.library.setNote.mockRejectedValueOnce(new Error("down"));

    await user.type(await noteField(), "!");
    await act(() => router.navigate({ to: "/" }));

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
  });

  it("shows the count from 9000 characters", async () => {
    await open(GAME, { ...ENTRY, note: "a".repeat(8999) });
    const field = await noteField();
    expect(screen.queryByText(/of 10,000/)).toBeNull();

    fireEvent.change(field, { target: { value: "a".repeat(9000) } });

    expect(screen.getByText("9,000 of 10,000")).toBeTruthy();
  });

  it("doesn't send a note over the limit", async () => {
    const { api, user } = await open();
    const field = await noteField();

    fireEvent.change(field, { target: { value: "a".repeat(10_001) } });
    await user.tab();
    fireEvent(window, new Event("pagehide"));

    expect(screen.getByText(/Too long/)).toBeTruthy();
    expect(api.library.setNote).not.toHaveBeenCalled();
  });
});

describe("removing a game", () => {
  const ask = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: "Remove from my games" }));
    return screen.findByRole("dialog", { name: "Remove “Hades” from your games?" });
  };

  it("does nothing on Esc", async () => {
    const { api, user } = await open();

    await ask(user);
    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.library.remove).not.toHaveBeenCalled();
  });

  it("leaves a page like that of a new game", async () => {
    const { api, user } = await open();

    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(api.library.remove).toHaveBeenCalledWith({ gameId: "7" });
    await screen.findByRole("button", { name: "Add to my games" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.queryByRole("textbox", { name: "My note" })).toBeNull();
  });

  it("keeps focus on the page once the game has gone", async () => {
    const { user } = await open();

    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await screen.findByRole("button", { name: "Add to my games" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
    });
  });

  it("still says so when the refusal comes after leaving", async () => {
    const { api, user, router } = await open();
    const refused = Promise.withResolvers<never>();
    api.library.remove.mockReturnValueOnce(refused.promise);

    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await act(() => router.navigate({ to: "/" }));
    await act(async () => {
      refused.reject(new Error("down"));
      await refused.promise.catch(() => undefined);
    });

    expect(await screen.findByText("Not saved. Try again")).toBeTruthy();
  });

  it("doesn't call an overlong note lost when the game is removed", async () => {
    const { user } = await open();

    fireEvent.change(await noteField(), { target: { value: "a".repeat(10_001) } });
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    await screen.findByRole("button", { name: "Add to my games" });
    expect(screen.queryByText("Not saved. Try again")).toBeNull();
  });

  it("keeps the window open with the reason when refused", async () => {
    const { api, user } = await open();
    api.library.remove.mockRejectedValueOnce(new Error("down"));

    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(await within(dialog).findByText("Not saved. Try again")).toBeTruthy();
    await screen.findByRole("button", { name: "Remove from my games", hidden: true });
  });

  it("keeps the window and the note when the network is gone altogether", async () => {
    const { api, user } = await open();
    const refused = Promise.withResolvers<never>();
    api.library.remove.mockReturnValueOnce(refused.promise);
    api.library.entry.mockRejectedValue(new Error("down"));

    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(screen.queryByRole("textbox", { name: "My note", hidden: true })).toBeNull();
    });
    await act(async () => {
      refused.reject(new Error("down"));
      await refused.promise.catch(() => undefined);
    });

    expect(await within(dialog).findByText("Not saved. Try again")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(await noteField()).toHaveProperty("value", ENTRY.note);
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Remove from my games" }),
      );
    });
  });

  it("falls back to what the server agreed to, not a change it refused", async () => {
    const { api, user } = await open();
    const refused = Promise.withResolvers<never>();
    api.library.set.mockReturnValueOnce(refused.promise);
    api.library.remove.mockRejectedValueOnce(new Error("down"));
    api.library.entry.mockRejectedValue(new Error("down"));

    await user.click(await screen.findByRole("button", { name: /Playing/ }));
    await user.click(await screen.findByRole("radio", { name: "Completed" }));
    await user.keyboard("{Escape}");
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await act(async () => {
      refused.reject(new Error("down"));
      await refused.promise.catch(() => undefined);
    });

    await user.click(await within(dialog).findByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("button", { name: /Playing/ })).toBeTruthy();
    expect(await noteField()).toHaveProperty("value", ENTRY.note);
  });
});
