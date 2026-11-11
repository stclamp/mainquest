import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const GAME = {
  id: "1",
  name: "God of War Ragnarök",
  releaseYear: 2022,
  coverUrl: null,
  genres: [],
  platforms: [],
  summary: null,
  igdbUrl: "https://www.igdb.com/games/gow",
  backgroundUrl: null,
  fetchedAt: "2026-11-06T10:00:00.000Z",
};

const ENTRY = {
  gameId: "1",
  status: "playing",
  rating: null,
  note: "",
  addedAt: "2026-11-10T10:00:00.000Z",
  updatedAt: "2026-11-10T10:00:00.000Z",
  playtime: null,
  trophies: [
    {
      provider: "psn",
      name: "God of War Ragnarök",
      platform: "PS5",
      earned: 2,
      total: 4,
      progress: 37,
      platinum: false,
    },
  ],
};

const trophy = (fields: object) => ({
  id: "0",
  type: "bronze",
  hidden: false,
  name: "Brothers",
  detail: "Complete the prologue",
  iconUrl: "/api/connections/trophy-icon/abc",
  earned: false,
  earnedAt: null,
  rate: 49.3,
  ...fields,
});

const READY_SET = {
  id: "NPWR22392_00",
  provider: "psn",
  name: "God of War Ragnarök",
  platform: "PS5",
  earned: 2,
  total: 4,
  state: "ready",
  refreshing: false,
  groups: [
    {
      id: "default",
      name: null,
      achievements: [
        trophy({ id: "0", type: "platinum", name: "The Bear and the Wolf", rate: 7.8 }),
        trophy({
          id: "1",
          hidden: true,
          name: "The Florist",
          detail: "Collect one flower from each realm",
        }),
        trophy({ id: "2", earned: true, earnedAt: "2026-10-18T13:19:28.000Z" }),
      ],
    },
    {
      id: "001",
      name: "God of War Ragnarök: Valhalla",
      achievements: [
        trophy({
          id: "3",
          type: "silver",
          name: "Valhalla",
          hidden: true,
          earned: true,
          earnedAt: "2025-03-01T10:00:00.000Z",
        }),
      ],
    },
  ],
};

async function open(prepare: (api: Api) => void) {
  const api = createFakeApi({ user: ADMIN });
  api.catalog.game.mockResolvedValue(GAME);
  api.library.entry.mockResolvedValue(ENTRY);
  prepare(api);
  const history = createMemoryHistory({ initialEntries: ["/games/1"] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("main");
  return { api, user: userEvent.setup() };
}

/** The section once the list's answer has been drawn. */
async function section(name = "Trophies") {
  const region = await screen.findByRole("region", { name });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return region;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-11T12:00:00Z") });
  await setLanguage("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the trophy list on the game page", () => {
  it("lists every trophy with its kind, rarity and date, the earned ones apart", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    expect(within(region).getByText("2 of 4")).toBeTruthy();
    const rows = within(region).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(rows[0]?.textContent).toContain(
      "The Bear and the Wolf, platinum, 7.8% of players, not earned",
    );
    expect(rows[2]?.textContent).toContain("Brothers, bronze, 49.3% of players, earned October 18");
    expect(rows[2]?.getAttribute("data-earned")).toBe("true");
    expect(rows[0]?.getAttribute("data-earned")).toBe("false");
    // Another year carries the year.
    expect(within(rows[3] ?? region).getByText("Mar 1, 2025")).toBeTruthy();
    expect(
      within(region).getByRole("heading", { level: 3, name: /Valhalla · 1 of 1/ }),
    ).toBeTruthy();
  });

  it("asks for the list in the interface's language", async () => {
    await setLanguage("ru");
    const { api } = await open((fake) => {
      fake.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    await section(ru.achievements.title);

    expect(api.connections.achievements).toHaveBeenCalledWith({ gameId: "1", language: "ru" });
    expect(
      screen.getByRole("button", { name: ru.achievements.filter.earned.replace("{{n}}", "2") }),
    ).toBeTruthy();
  });

  it("filters by earned and not earned, and says when nothing is left", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    await user.click(within(region).getByRole("button", { name: "Earned (2)" }));
    expect(within(region).getAllByRole("listitem")).toHaveLength(2);
    expect(
      within(region).getByRole("button", { name: "Earned (2)" }).getAttribute("aria-pressed"),
    ).toBe("true");

    await user.click(within(region).getByRole("button", { name: "Not earned (2)" }));
    expect(within(region).getAllByRole("listitem")).toHaveLength(2);
    // The expansion has nothing left to show, so its heading goes too.
    expect(within(region).queryByRole("heading", { name: /Valhalla/ })).toBeNull();
  });

  it("keeps a hidden trophy out of sight until asked, and shows an earned one in full", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    expect(within(region).queryByText("The Florist")).toBeNull();
    expect(within(region).getByText("Hidden trophy")).toBeTruthy();
    expect(within(region).getByText("Valhalla")).toBeTruthy();

    await user.click(within(region).getByRole("button", { name: "Reveal hidden trophy" }));
    expect(within(region).getByText("The Florist")).toBeTruthy();
    // The button is gone, and focus stays on its row rather than falling out of the page.
    expect(document.activeElement?.textContent).toContain("The Florist");
    expect(within(region).getByText("Collect one flower from each realm")).toBeTruthy();
  });

  it("says the list is on its way and asks again until it comes", async () => {
    const { api } = await open((fake) => {
      fake.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, state: "loading", groups: [] }],
      });
    });
    const region = await section();
    expect(within(region).getAllByText("Loading the trophy list…").length).toBeGreaterThan(0);

    api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    vi.useRealTimers();
    expect(await within(region).findByText("Brothers", {}, { timeout: 5000 })).toBeTruthy();
  });

  it("holds the skeleton back for a quick answer", async () => {
    let answer: (value: unknown) => void = () => undefined;
    await open((api) => {
      api.connections.achievements.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
    });
    const region = await screen.findByRole("region", { name: "Trophies" });
    const skeleton = () => region.querySelector('div[aria-hidden="true"]');

    expect(skeleton()).toBeNull();
    vi.useRealTimers();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(skeleton()).not.toBeNull();
    await act(async () => {
      answer({ sets: [READY_SET] });
      await Promise.resolve();
    });
  });

  it("tells a screen reader when the list arrives and what a filter shows", async () => {
    const { api, user } = await open((fake) => {
      fake.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, state: "loading", groups: [] }],
      });
    });
    const region = await section();
    const live = () => region.querySelector('[aria-live="polite"]')?.textContent;
    expect(live()).toBe("Loading the trophy list…");

    api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    vi.useRealTimers();
    await within(region).findByText("Brothers", {}, { timeout: 5000 });
    expect(live()).toBe("Trophy list loaded: 4");

    await user.click(within(region).getByRole("button", { name: "Earned (2)" }));
    expect(live()).toBe("Showing: 2");
    await user.click(within(region).getByRole("button", { name: "All (4)" }));
    expect(live()).toBe("Showing: 4");
  });

  it.each([
    ["waiting", "The list will appear after the nightly update"],
    ["failed", "PlayStation didn't answer. We'll try again tonight"],
    ["unavailable", "The trophy list will load once PlayStation updates again"],
  ])("explains a %s list", async (state, text) => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, state, groups: [] }],
      });
    });
    const region = await section();

    expect(within(region).getByText(text)).toBeTruthy();
    expect(within(region).queryByRole("button", { name: /All/ })).toBeNull();
  });

  it("fails on its own with a retry, while the rest of the page works", async () => {
    const { api, user } = await open((fake) => {
      fake.connections.achievements.mockRejectedValue(new Error("down"));
    });
    const region = await section();

    expect(screen.getByRole("heading", { level: 1, name: "God of War Ragnarök" })).toBeTruthy();
    api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    await user.click(within(region).getByRole("button", { name: "Try again" }));
    expect(await within(region).findByText("Brothers")).toBeTruthy();
  });

  it("shows the first hundred of a long set and the rest on request", async () => {
    const many = Array.from({ length: 243 }, (_, index) =>
      trophy({ id: String(index), name: `Trophy ${String(index)}` }),
    );
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, groups: [{ id: "default", name: null, achievements: many }] }],
      });
    });
    const region = await section();

    expect(within(region).getAllByRole("listitem")).toHaveLength(100);
    await user.click(within(region).getByRole("button", { name: "Show all (243)" }));
    expect(within(region).getAllByRole("listitem")).toHaveLength(243);
  });

  it("gives each set of a game its own heading", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({
        sets: [
          { ...READY_SET, id: "a", platform: "PS4" },
          { ...READY_SET, id: "b", platform: "PS5" },
        ],
      });
    });
    const region = await section();

    expect(within(region).getByRole("heading", { level: 3, name: /^PS4/ })).toBeTruthy();
    expect(within(region).getByRole("heading", { level: 3, name: /^PS5/ })).toBeTruthy();
    expect(within(region).getAllByRole("heading", { level: 4, name: /Valhalla/ })).toHaveLength(2);
  });

  it("links the summary under the hours to the list", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });

    const link = await screen.findByRole("link", { name: "Trophies: 2 of 4, 37 percent" });
    expect(link.getAttribute("href")).toBe("#trophies");
  });
});
