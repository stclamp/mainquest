import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeApi, ADMIN, MEMBER } from "./auth/fake-api.js";
import type { SessionUser } from "./auth/session.js";
import { detectLanguage, setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

const failure = vi.hoisted(() => ({ active: false }));

vi.mock("./screens/StatsYear.js", async (importActual) => {
  const actual = await importActual<typeof import("./screens/StatsYear.js")>();
  return {
    ...actual,
    StatsYear: (props: { year: number }) => {
      if (failure.active) throw new Error("Screen failed");
      return actual.StatsYear(props);
    },
  };
});

async function open(path: string, user: SessionUser = ADMIN) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api: createFakeApi({ user }), queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("main");
  return { history, router, user: userEvent.setup() };
}

const mainMenus = () => screen.getAllByRole("navigation", { name: "Main menu" });

function headerNav() {
  const [menu] = mainMenus();
  if (!menu) throw new Error("The header menu is missing.");
  return menu;
}

function bottomNav() {
  const [, menu] = mainMenus();
  if (!menu) throw new Error("The bottom menu is missing.");
  return menu;
}

const headerAccount = () => within(screen.getByRole("banner")).getByRole("button");

beforeEach(() => setLanguage("en"));

afterEach(() => {
  failure.active = false;
});

describe("addresses", () => {
  it("opens /search directly", async () => {
    await open("/search");

    expect(await screen.findByRole("heading", { level: 1, name: "Search" })).toBeTruthy();
    expect(document.title).toBe("Search — MainQuest");
  });

  it("opens /stats directly", async () => {
    await open("/stats");

    expect(await screen.findByRole("heading", { level: 1, name: "Statistics" })).toBeTruthy();
    expect(
      await screen.findByRole("link", { name: "Connect Steam, PlayStation or Xbox" }),
    ).toBeTruthy();
    expect(document.title).toBe("Statistics — MainQuest");
  });

  it("opens /diary directly", async () => {
    await open("/diary");

    expect(await screen.findByRole("heading", { level: 1, name: "Diary" })).toBeTruthy();
    expect(
      await screen.findByText("Statuses, hours and achievements will show up here."),
    ).toBeTruthy();
    expect(document.title).toBe("Diary — MainQuest");
  });

  it("opens /connections directly", async () => {
    await open("/connections");

    expect(await screen.findByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 2, name: "Steam" })).toBeTruthy();
    expect(document.title).toBe("Connections — MainQuest");
  });

  it("opens /admin directly as the people in the settings", async () => {
    await open("/admin");

    expect(await screen.findByRole("heading", { level: 1, name: "People" })).toBeTruthy();
    expect(document.title).toBe("People — MainQuest");
  });

  it("offers two equal first steps on the home screen", async () => {
    await open("/");

    expect(screen.getByRole("heading", { level: 1, name: "My games" })).toBeTruthy();
    const connect = await screen.findByRole("link", { name: "Connect your library" });
    expect(connect.getAttribute("href")).toBe("/connections");
    expect(screen.getByRole("link", { name: "Find your first game" }).getAttribute("href")).toBe(
      "/search",
    );
    expect(document.title).toBe("MainQuest");
  });

  it("hides the admin section from a member", async () => {
    await open("/admin", MEMBER);

    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
  });

  it("keeps the shell around an unknown address", async () => {
    await open("/nope");

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "My games" })).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
  });

  it("keeps the shell when a screen fails and recovers on retry", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failure.active = true;
    // A past year: an empty current year would leave for all time instead.
    const { user } = await open("/stats/2020");

    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByRole("heading", { level: 1, name: "Couldn't open the page" }),
    ).toBeTruthy();
    expect(document.title).toBe("Couldn't open the page — MainQuest");
    expect(screen.getByRole("banner")).toBeTruthy();

    failure.active = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "2020 in review" })).toBeTruthy();
    consoleError.mockRestore();
  });
});

describe("navigation", () => {
  it("moves between sections and back without losing the address", async () => {
    const { history, user } = await open("/");

    await user.click(within(headerNav()).getByRole("link", { name: "Statistics" }));
    expect(await screen.findByRole("heading", { name: "Statistics" })).toBeTruthy();
    expect(history.location.pathname).toBe("/stats");

    await act(async () => {
      history.back();
      await Promise.resolve();
    });
    expect(await screen.findByRole("heading", { name: "My games" })).toBeTruthy();
  });

  it("returns home from the logo", async () => {
    const { history, user } = await open("/stats");

    await user.click(screen.getByRole("link", { name: "MainQuest" }));

    await screen.findByRole("heading", { name: "My games" });
    expect(history.location.pathname).toBe("/");
  });

  it("marks only the current section", async () => {
    await open("/diary");

    const current = within(headerNav())
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.textContent)).toEqual(["Diary"]);
  });

  const bottomAccount = () => within(bottomNav()).getByRole("button", { name: "Account" });

  it.each(["/connections", "/settings", "/admin", "/settings/", "/Settings", "/settings/keys"])(
    "marks Account in the bottom bar on %s",
    async (path) => {
      await open(path);

      expect(bottomAccount().getAttribute("aria-current")).toBe("page");
    },
  );

  it.each(["/", "/diary", "/settings/nope"])("leaves Account unmarked on %s", async (path) => {
    await open(path);

    expect(bottomAccount().hasAttribute("aria-current")).toBe(false);
  });

  it("never marks the header account button", async () => {
    await open("/settings");

    expect(headerAccount().hasAttribute("aria-current")).toBe(false);
  });

  it("marks no section on an unknown address below one", async () => {
    await open("/diary/nope");

    await screen.findByRole("heading", { name: "Page not found" });
    const links = within(headerNav()).getAllByRole("link");
    expect(links.some((link) => link.hasAttribute("aria-current"))).toBe(false);
  });

  it("marks a section on its address with a trailing slash", async () => {
    await open("/diary/");

    const diary = within(headerNav()).getByRole("link", { name: "Diary" });
    expect(diary.getAttribute("aria-current")).toBe("page");
  });
});

describe("search field", () => {
  const field = () => screen.getByRole("combobox", { name: "Find or add a game" });

  it("opens the search address with the trimmed query", async () => {
    const { router, user } = await open("/");

    await user.type(field(), "  elden ring  {Enter}");

    await screen.findByRole("heading", { name: "Search" });
    expect(router.state.location.search).toEqual({ q: "elden ring" });
    expect(field()).toHaveProperty("value", "elden ring");
    expect(document.activeElement).toBe(field());
  });

  it("trims the field when the address stays the same", async () => {
    const { user } = await open("/search?q=hades");

    await user.type(field(), "  {Enter}");

    await waitFor(() => {
      expect(field()).toHaveProperty("value", "hades");
    });
  });

  it("clears a field of spaces", async () => {
    const { user } = await open("/");

    await user.type(field(), "   {Enter}");

    await screen.findByRole("heading", { name: "Search" });
    expect(field()).toHaveProperty("value", "");
  });

  it("goes to plain search from an empty field", async () => {
    const { router, user } = await open("/");

    await user.type(field(), "{Enter}");

    await screen.findByRole("heading", { name: "Search" });
    expect(router.state.location.search).toEqual({});
  });

  it("follows the address", async () => {
    const { user } = await open("/search?q=hades");
    expect(field()).toHaveProperty("value", "hades");

    await user.click(within(headerNav()).getByRole("link", { name: "Diary" }));
    await screen.findByRole("heading", { name: "Diary" });

    expect(field()).toHaveProperty("value", "");
  });

  it.each(["2077", "1.0", "1e3", "[1]", "true"])("keeps %s as written", async (query) => {
    await open(`/search?q=${encodeURIComponent(query)}`);

    expect(field()).toHaveProperty("value", query);
  });

  it("ignores a query outside the search screen", async () => {
    const { router, user } = await open("/diary?q=2077");
    expect(field()).toHaveProperty("value", "");

    await user.type(field(), "hades{Enter}");

    await screen.findByRole("heading", { name: "Search" });
    expect(router.state.location.search).toEqual({ q: "hades" });
  });
});

describe("account menu", () => {
  const popupLink = () => screen.queryByRole("link", { name: "Connections" });

  async function waitForClosed() {
    await waitFor(() => {
      expect(popupLink()).toBeNull();
    });
    return popupLink();
  }

  it("is closed until the button opens it", async () => {
    const { user } = await open("/");
    expect(popupLink()).toBeNull();

    await user.click(headerAccount());

    expect(popupLink()).toBeTruthy();
    expect(headerAccount().getAttribute("aria-expanded")).toBe("true");
  });

  it("closes after a pick and opens the screen", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());

    await user.click(screen.getByRole("link", { name: "Connections" }));

    await screen.findByRole("heading", { name: "Connections" });
    expect(popupLink()).toBeNull();
  });

  it("closes on Escape and returns focus to the button", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());
    await user.tab();

    await user.keyboard("{Escape}");

    expect(popupLink()).toBeNull();
    expect(document.activeElement).toBe(headerAccount());
  });

  it("closes on Escape when focus never reached it", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(await waitForClosed()).toBeNull();
    expect(document.activeElement).toBe(headerAccount());
  });

  it("closes on an outside press", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());

    await user.click(screen.getByRole("heading", { name: "My games" }));

    expect(popupLink()).toBeNull();
  });

  it("closes when Tab leaves its last item in the bottom menu", async () => {
    const { user } = await open("/");
    await user.click(within(bottomNav()).getByRole("button", { name: "Account" }));
    screen.getByRole("button", { name: "Sign out" }).focus();

    await user.tab();

    expect(await waitForClosed()).toBeNull();
  });

  it("closes when its button goes out of view", async () => {
    const reports = new Map<Element, IntersectionObserverCallback>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly report: IntersectionObserverCallback) {}
        observe(target: Element) {
          reports.set(target, this.report);
        }
        disconnect = vi.fn();
      },
    );
    const { user } = await open("/");
    await user.click(headerAccount());

    act(() => {
      const hidden = [{ isIntersecting: false }] as IntersectionObserverEntry[];
      reports.get(headerAccount())?.(hidden, {} as IntersectionObserver);
    });

    expect(await waitForClosed()).toBeNull();
    vi.unstubAllGlobals();
  });

  it("stays open while a press inside takes focus to nothing", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());
    const link = screen.getByRole("link", { name: "Settings" });
    link.focus();

    fireEvent.pointerDown(link);
    fireEvent.blur(link, { relatedTarget: null });

    expect(popupLink()).toBeTruthy();
    fireEvent.pointerUp(link);
  });

  it("closes when focus leaves it", async () => {
    const { user } = await open("/");
    await user.click(headerAccount());
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();

    expect(popupLink()).toBeNull();
  });
});

describe("language", () => {
  it.each([
    ["ru-RU", "ru"],
    ["ru", "ru"],
    ["de", "en"],
    ["en-GB", "en"],
  ])("maps %s to %s", (browserLanguage, language) => {
    expect(detectLanguage(browserLanguage)).toBe(language);
  });

  it("shows Russian text and sets the page language", async () => {
    await setLanguage("ru");
    await open("/stats");

    expect(screen.getByRole("heading", { name: ru.nav.stats })).toBeTruthy();
    expect(await screen.findByText(ru.stats.empty)).toBeTruthy();
    expect(document.documentElement.lang).toBe("ru");
  });
});
