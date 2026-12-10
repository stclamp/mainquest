import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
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
      setId: "NPWR22392_00",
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
  points: null,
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
  const history = createMemoryHistory({ initialEntries: ["/games/1?tab=achievements"] });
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

const tiles = (region: HTMLElement) =>
  within(region)
    .getAllByRole("listitem")
    .map((cell) => within(cell).getByRole("button"));
const panel = (region: HTMLElement) =>
  within(region).getByRole("complementary", { name: "Details" });

const STEAM_SUMMARY = {
  provider: "steam",
  setId: "1643320",
  name: "S.T.A.L.K.E.R. 2",
  platform: "",
  earned: 2,
  total: 3,
  progress: 66,
  platinum: false,
};
const STEAM_ENTRY = { ...ENTRY, trophies: [STEAM_SUMMARY] };
const achievement = (fields: object) => trophy({ type: null, ...fields });
const STEAM_SET = {
  id: "1643320",
  provider: "steam",
  name: "S.T.A.L.K.E.R. 2",
  platform: "",
  earned: 2,
  total: 3,
  state: "ready",
  refreshing: false,
  groups: [
    {
      id: "default",
      name: null,
      achievements: [
        achievement({
          id: "Progressive_DoHeadshots",
          name: "Clincher",
          detail: "100 enemies shot in the head",
          earned: true,
          earnedAt: "2026-10-18T13:19:28.000Z",
          rate: 58,
        }),
        achievement({
          id: "GoodbyeLesserZone",
          hidden: true,
          name: "Good hunting, stalker",
          detail: "Leave the Lesser Zone",
          earned: true,
          earnedAt: "2026-10-19T13:19:28.000Z",
          rate: 63.6,
        }),
        // Steam tells the text of a hidden achievement to no one who hasn't earned it.
        achievement({ id: "EndingKorshunov", hidden: true, name: "Brave new world", detail: "" }),
      ],
    },
  ],
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-11T12:00:00Z") });
  await setLanguage("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the trophy grid on the game page", () => {
  it("shows every trophy as an icon, earned ones apart, read out in full", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    expect(within(region).getByText("2 of 4")).toBeTruthy();
    const all = tiles(region);
    expect(all).toHaveLength(4);
    expect(all[0]?.getAttribute("aria-label")).toBe(
      "The Bear and the Wolf, platinum, 7.8% of players have it, not earned",
    );
    expect(all[2]?.getAttribute("aria-label")).toBe(
      "Brothers, bronze, 49.3% of players have it, earned October 18",
    );
    expect(all[2]?.getAttribute("data-earned")).toBe("true");
    expect(all[0]?.getAttribute("data-earned")).toBe("false");
    expect(
      within(region).getByRole("heading", { level: 3, name: /Valhalla · 1 of 1/ }),
    ).toBeTruthy();
    expect(within(region).getByText("2 of 4 · 37%")).toBeTruthy();
  });

  it("describes the latest earned in the panel until another is picked or pointed at", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    expect(within(panel(region)).getByText("Brothers")).toBeTruthy();
    expect(within(panel(region)).getByText("Earned October 18, 2026")).toBeTruthy();
    expect(within(panel(region)).getByText("bronze · 49.3% of players have it")).toBeTruthy();

    const bear = tiles(region)[0];
    if (!bear) throw new Error("no tile");
    await user.hover(bear);
    expect(within(panel(region)).getByText("The Bear and the Wolf")).toBeTruthy();
    expect(within(panel(region)).getByText("Not earned")).toBeTruthy();
    await user.unhover(bear);
    expect(within(panel(region)).getByText("Brothers")).toBeTruthy();

    await user.click(bear);
    expect(bear.getAttribute("aria-pressed")).toBe("true");
    await user.unhover(bear);
    expect(within(panel(region)).getByText("The Bear and the Wolf")).toBeTruthy();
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

    await user.click(within(region).getByRole("button", { name: "Earned 2" }));
    expect(tiles(region)).toHaveLength(2);
    expect(
      within(region).getByRole("button", { name: "Earned 2" }).getAttribute("aria-pressed"),
    ).toBe("true");

    await user.click(within(region).getByRole("button", { name: "Not earned 2" }));
    expect(tiles(region)).toHaveLength(2);
    // The expansion has nothing left to show, so its heading goes too.
    expect(within(region).queryByRole("heading", { name: /Valhalla/ })).toBeNull();
  });

  it("puts the rarest first, or the newest earned first, within each group", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();
    const names = () => tiles(region).map((tile) => tile.getAttribute("aria-label")?.split(",")[0]);

    await user.click(within(region).getByRole("button", { name: "Rarest first" }));
    expect(names()).toEqual(["The Bear and the Wolf", "Hidden trophy", "Brothers", "Valhalla"]);
    await user.click(within(region).getByRole("button", { name: "By date" }));
    expect(names()).toEqual(["Brothers", "The Bear and the Wolf", "Hidden trophy", "Valhalla"]);
  });

  it("shows the rarest the person earned", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();

    const rarest = within(region).getByText("Your rarest").parentElement;
    if (!rarest) throw new Error("no block");
    const items = within(rarest).getAllByRole("button");
    expect(items.map((item) => item.getAttribute("aria-label")?.split(",")[0])).toEqual([
      "Brothers",
      "Valhalla",
    ]);
    expect(within(rarest).getAllByText("49.3% of players have it")).toHaveLength(2);
  });

  it("has no rarest block while nothing is earned", async () => {
    const none = READY_SET.groups.map((group) => ({
      ...group,
      achievements: group.achievements.map((item) => ({ ...item, earned: false, earnedAt: null })),
    }));
    await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [{ ...READY_SET, groups: none }] });
    });
    const region = await section();

    expect(within(region).queryByText("Your rarest")).toBeNull();
  });

  it("keeps a hidden trophy out of sight until asked, and shows an earned one in full", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();
    const florist = tiles(region)[1];
    if (!florist) throw new Error("no tile");
    expect(florist.getAttribute("aria-label")).toBe(
      "Hidden trophy, bronze, 49.3% of players have it, not earned",
    );

    await user.click(florist);
    expect(within(panel(region)).getByText("Hidden trophy")).toBeTruthy();
    // Picking a hidden one takes focus straight to its reveal button, past the rest of the grid.
    expect(document.activeElement).toBe(
      within(region).getByRole("button", { name: "Reveal hidden trophy" }),
    );
    expect(within(region).queryByText("The Florist")).toBeNull();
    await user.click(within(region).getByRole("button", { name: "Reveal hidden trophy" }));
    expect(within(panel(region)).getByText("The Florist")).toBeTruthy();
    expect(within(panel(region)).getByText("Collect one flower from each realm")).toBeTruthy();
    // The button is gone, and focus stays on the tile rather than falling out of the page.
    expect(document.activeElement).toBe(tiles(region)[1]);
    expect(tiles(region)[1]?.getAttribute("aria-label")).toMatch(/^The Florist/);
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
    await waitFor(
      () => {
        expect(tiles(region)).toHaveLength(4);
      },
      { timeout: 5000 },
    );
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
    await waitFor(
      () => {
        expect(live()).toBe("Trophy list loaded: 4");
      },
      { timeout: 5000 },
    );

    await user.click(within(region).getByRole("button", { name: "Earned 2" }));
    expect(live()).toBe("Showing: 2");
    await user.click(within(region).getByRole("button", { name: "All 4" }));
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
    await waitFor(() => {
      expect(tiles(region)).toHaveLength(4);
    });
  });

  it("shows the first two hundred of a long set and the rest on request", async () => {
    // Enough to pass the cut; a thousand buttons only slow the fake browser down.
    const many = Array.from({ length: 400 }, (_, index) =>
      trophy({ id: String(index), name: `Trophy ${String(index)}` }),
    );
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, groups: [{ id: "default", name: null, achievements: many }] }],
      });
    });
    const region = await section();

    expect(tiles(region)).toHaveLength(200);
    await user.click(within(region).getByRole("button", { name: "Show all (400)" }));
    expect(tiles(region)).toHaveLength(400);
  });
});

describe("one game, several sets", () => {
  it("shows one set at a time, opening the one with the latest unlock", async () => {
    const { user } = await open((api) => {
      api.library.entry.mockResolvedValue({
        ...ENTRY,
        trophies: [...ENTRY.trophies, STEAM_SUMMARY],
      });
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET, STEAM_SET] });
    });
    const region = await section("Trophies and achievements");

    const steam = within(region).getByRole("button", { name: "Steam2/3" });
    const ps = within(region).getByRole("button", { name: "PlayStation 52/4" });
    // Steam comes first, but the latest unlock is from October 19, on Steam.
    expect(steam.getAttribute("aria-pressed")).toBe("true");
    expect(tiles(region)).toHaveLength(3);
    expect(steam.compareDocumentPosition(ps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(within(region).getByRole("button", { name: "Earned 2" }));
    await user.click(ps);
    expect(ps.getAttribute("aria-pressed")).toBe("true");
    expect(tiles(region)).toHaveLength(4);
    expect(within(region).getByRole("button", { name: "All 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("keeps the order picked when another set is opened", async () => {
    const { user } = await open((api) => {
      api.library.entry.mockResolvedValue({
        ...ENTRY,
        trophies: [...ENTRY.trophies, STEAM_SUMMARY],
      });
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET, STEAM_SET] });
    });
    const region = await section("Trophies and achievements");

    await user.click(within(region).getByRole("button", { name: "Rarest first" }));
    await user.click(within(region).getByRole("button", { name: "PlayStation 52/4" }));
    expect(
      within(region).getByRole("button", { name: "Rarest first" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(tiles(region)[0]?.getAttribute("aria-label")).toMatch(/^The Bear and the Wolf/);
  });

  it("opens Steam first when nothing is earned anywhere", async () => {
    const unearned = (set: typeof READY_SET | typeof STEAM_SET) => ({
      ...set,
      groups: set.groups.map((group) => ({
        ...group,
        achievements: group.achievements.map((item) => ({
          ...item,
          earned: false,
          earnedAt: null,
        })),
      })),
    });
    await open((api) => {
      api.library.entry.mockResolvedValue({
        ...ENTRY,
        trophies: [...ENTRY.trophies, STEAM_SUMMARY],
      });
      api.connections.achievements.mockResolvedValue({
        sets: [unearned(READY_SET), unearned(STEAM_SET)],
      });
    });
    const region = await section("Trophies and achievements");

    expect(
      within(region).getByRole("button", { name: "Steam2/3" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("names sets of one game by platform, and Steam apps by their Steam names", async () => {
    await open((api) => {
      api.connections.achievements.mockResolvedValue({
        sets: [
          { ...READY_SET, id: "a", platform: "PS4" },
          { ...READY_SET, id: "b", platform: "PS5" },
          { ...STEAM_SET, id: "220", name: "Half-Life 2" },
          { ...STEAM_SET, id: "380", name: "Half-Life 2: Episode One" },
        ],
      });
    });
    const region = await section("Trophies and achievements");

    for (const name of [
      "Half-Life 2",
      "Half-Life 2: Episode One",
      "PlayStation 4",
      "PlayStation 5",
    ]) {
      expect(within(region).getByRole("button", { name: new RegExp(`^${name}\\d`) })).toBeTruthy();
    }
  });

  it("opens the set a line of the strip leads to, and the latest unlock it names", async () => {
    const { user } = await open((api) => {
      api.library.entry.mockResolvedValue({
        ...ENTRY,
        trophies: [...ENTRY.trophies, STEAM_SUMMARY],
      });
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET, STEAM_SET] });
    });
    const region = await section("Trophies and achievements");
    const strip = screen.getByRole("region", { name: "My progress" });

    await user.click(within(strip).getByRole("link", { name: /^PlayStation 5: 2 of 4/ }));
    expect(
      within(region).getByRole("button", { name: "PlayStation 52/4" }).getAttribute("aria-pressed"),
    ).toBe("true");

    const latest = within(strip).getByRole("link", { name: /Good hunting, stalker/ });
    expect(latest.textContent).toContain("October 19, 2026 · Steam");
    await user.click(latest);
    expect(
      within(region).getByRole("button", { name: "Steam2/3" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(panel(region)).getByText("Good hunting, stalker")).toBeTruthy();
    expect(panel(region).getAttribute("data-open")).toBe("true");
  });

  it("opens the set an address names", async () => {
    window.history.replaceState(null, "", "#trophies");
    try {
      await open((api) => {
        api.library.entry.mockResolvedValue({
          ...ENTRY,
          trophies: [...ENTRY.trophies, STEAM_SUMMARY],
        });
        api.connections.achievements.mockResolvedValue({ sets: [READY_SET, STEAM_SET] });
      });
      const region = await section("Trophies and achievements");

      // The latest unlock is on Steam, but the address asks for the trophies.
      expect(
        within(region)
          .getByRole("button", { name: "PlayStation 52/4" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
    } finally {
      window.history.replaceState(null, "", "#");
    }
  });

  it("lets a filter speak while another set is still loading", async () => {
    const { user } = await open((api) => {
      api.library.entry.mockResolvedValue({
        ...ENTRY,
        trophies: [...ENTRY.trophies, STEAM_SUMMARY],
      });
      api.connections.achievements.mockResolvedValue({
        sets: [{ ...READY_SET, state: "loading", groups: [] }, STEAM_SET],
      });
    });
    const region = await section("Trophies and achievements");
    const live = () => region.querySelector('[aria-live="polite"]')?.textContent;

    expect(live()).toBe("");
    await user.click(within(region).getByRole("button", { name: "Earned 2" }));
    expect(live()).toBe("Showing: 2");
  });

  it("closes the panel with Escape and gives focus back to the tile", async () => {
    const { user } = await open((api) => {
      api.connections.achievements.mockResolvedValue({ sets: [READY_SET] });
    });
    const region = await section();
    const bear = tiles(region)[0];
    if (!bear) throw new Error("no tile");

    await user.click(bear);
    expect(panel(region).getAttribute("data-open")).toBe("true");
    await user.keyboard("{Escape}");
    expect(panel(region).getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(bear);

    await user.click(bear);
    await user.click(within(panel(region)).getByRole("button", { name: "Close" }));
    expect(panel(region).getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(bear);
  });
});

describe("Steam achievements in the grid", () => {
  it("reads an achievement out with its rarity and date, and no kind", async () => {
    await open((api) => {
      api.library.entry.mockResolvedValue(STEAM_ENTRY);
      api.connections.achievements.mockResolvedValue({ sets: [STEAM_SET] });
    });
    const region = await section("Achievements");

    expect(within(region).getByText("2 of 3")).toBeTruthy();
    expect(tiles(region)[0]?.getAttribute("aria-label")).toBe(
      "Clincher, 58.0% of players have it, earned October 18",
    );
    expect(screen.queryByRole("region", { name: "Trophies" })).toBeNull();
    expect(region.id).toBe("achievements");
  });

  it("reveals a hidden achievement's name, saying Steam keeps its text", async () => {
    const { user } = await open((api) => {
      api.library.entry.mockResolvedValue(STEAM_ENTRY);
      api.connections.achievements.mockResolvedValue({ sets: [STEAM_SET] });
    });
    const region = await section("Achievements");

    await user.click(tiles(region)[2] ?? region);
    expect(within(panel(region)).getByText("Hidden achievement")).toBeTruthy();
    await user.click(within(region).getByRole("button", { name: "Reveal hidden achievement" }));
    expect(within(panel(region)).getByText("Brave new world")).toBeTruthy();
    expect(
      within(panel(region)).getByText("Steam doesn't share descriptions of hidden achievements"),
    ).toBeTruthy();
    // Earned, a hidden one is shown in full.
    await user.click(tiles(region)[1] ?? region);
    expect(within(panel(region)).getByText("Leave the Lesser Zone")).toBeTruthy();
  });

  it("speaks of achievements in Russian, in their own gender", async () => {
    await setLanguage("ru");
    await open((api) => {
      api.library.entry.mockResolvedValue(STEAM_ENTRY);
      api.connections.achievements.mockResolvedValue({ sets: [STEAM_SET] });
    });
    const region = await section(ru.achievements.title_steam);

    const all = tiles(region);
    expect(all[0]?.getAttribute("aria-label")).toContain(
      ru.achievements.earnedOn_steam.replace(" {{date}}", ""),
    );
    expect(all[2]?.getAttribute("aria-label")).toContain(ru.achievements.notEarned_steam);
    const details = within(region).getByRole("complementary", { name: ru.achievements.panel });
    const earnedOn = ru.achievements.panelEarnedOn_steam.replace("{{date}}", "");
    expect(
      within(details).getByText((text) => text.startsWith(earnedOn) && text.endsWith(" 2026")),
    ).toBeTruthy();
    const [before = "", after = ""] = ru.achievements.rate.split("{{rate}}");
    // Russian writes a comma and a space before the percent sign.
    expect(
      within(details).getByText(
        (text) => text.startsWith(`${before}63,6`) && text.endsWith(after.trimStart()),
      ),
    ).toBeTruthy();
  });

  it("says Steam failed, in its own words", async () => {
    await open((api) => {
      api.library.entry.mockResolvedValue(STEAM_ENTRY);
      api.connections.achievements.mockResolvedValue({
        sets: [{ ...STEAM_SET, state: "failed", groups: [] }],
      });
    });
    const region = await section("Achievements");

    expect(within(region).getByText("Steam didn't answer. We'll try again tonight")).toBeTruthy();
  });
});
