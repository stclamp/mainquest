import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { ORPCError } from "@orpc/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHiddenNotice } from "./admin/hidden-notice.js";
import { ADMIN, createFakeApi, MEMBER, NO_GAMES, STEAM_CARD } from "./auth/fake-api.js";
import type { SessionUser } from "./auth/session.js";
import { setLanguage } from "./i18n.js";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const CONNECTION = {
  id: "p1",
  status: "ok",
  profile: "Kratos_77",
  displayName: "Kratos_77",
  avatarUrl: null,
  syncedAt: "2026-11-11T12:20:00.000Z",
  progress: null,
  gameCount: 41,
  unmatchedCount: 0,
  firstSnapshotDate: "2026-11-11",
  nextSyncAt: null,
};

const PSN_CARD = { provider: "psn", available: true, connection: null };

const withPsn = (fields: object | null, card: object = {}) => ({
  cards: [
    STEAM_CARD,
    { ...PSN_CARD, ...card, connection: fields === null ? null : { ...CONNECTION, ...fields } },
  ],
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
  queryClient.setQueryData(["library", "view"], { view: "grid6", showNames: false });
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

const playstation = () => screen.findByRole("region", { name: "PlayStation" });

beforeEach(async () => {
  await setLanguage("en");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-11T13:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  forgetHiddenNotice();
});

describe("the PlayStation card", () => {
  it("refuses text that can't be a PSN ID before asking the server", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn(null));
    });
    const region = await playstation();
    await user.type(within(region).getByLabelText("PSN Online ID"), "a b");
    await user.click(within(region).getByRole("button", { name: "Connect" }));

    expect(within(region).getByText(/3 to 16 Latin letters/)).toBeTruthy();
    expect(api.connections.connect).not.toHaveBeenCalled();
  });

  it("connects a PSN ID", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn(null));
      fake.connections.connect.mockResolvedValue({ ...CONNECTION, status: "pending" });
    });
    const region = await playstation();
    await user.type(within(region).getByLabelText("PSN Online ID"), "Kratos_77");
    await user.click(within(region).getByRole("button", { name: "Connect" }));

    expect(api.connections.connect).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "psn", profile: "Kratos_77" }),
    );
  });

  it("keeps sync now off for a day and says when it opens", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn({ nextSyncAt: "2026-11-12T12:20:00.000Z" }));
    });
    const region = await playstation();
    const button = within(region).getByRole("button", { name: "Sync now" });

    expect(button.getAttribute("aria-disabled")).toBe("true");
    const note = document.getElementById(button.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toMatch(/^Available again tomorrow at/);
    await user.click(button);
    expect(api.connections.sync).not.toHaveBeenCalled();
  });

  it("asks for a fresh card when the server says the day isn't over", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn({}));
      fake.connections.sync.mockRejectedValue(new ORPCError("TOO_SOON", { status: 429 }));
    });
    const region = await playstation();
    api.connections.list.mockResolvedValue(withPsn({ nextSyncAt: "2026-11-12T12:20:00.000Z" }));
    await user.click(within(region).getByRole("button", { name: "Sync now" }));

    expect(await within(region).findByText(/^Available again tomorrow at/)).toBeTruthy();
    expect(within(region).queryByText("Didn't work. Try again")).toBeNull();
  });

  it("says the admin has to renew the token, with a link for the admin", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn({ status: "key_expired" }));
    });
    const region = await playstation();

    expect(within(region).getByText(/PlayStation isn't updating/)).toBeTruthy();
    expect(within(region).getByRole("link", { name: "API keys" })).toBeTruthy();
  });

  it("gives a member no link when the token is gone", async () => {
    await open(
      "/connections",
      (fake) => {
        fake.connections.list.mockResolvedValue(withPsn({ status: "key_expired" }));
      },
      MEMBER,
    );
    const region = await playstation();

    expect(within(region).getByText(/PlayStation isn't updating/)).toBeTruthy();
    expect(within(region).queryByRole("link", { name: "API keys" })).toBeNull();
  });

  it("explains a hidden profile in PlayStation's words", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn({ status: "private" }));
    });
    const region = await playstation();

    expect(within(region).getByText(/make games and trophies public/)).toBeTruthy();
    expect(within(region).getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("is unavailable without the admin's token", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn(null, { available: false }));
    });
    const region = await playstation();

    expect(within(region).getByText(/the admin hasn't set a token/)).toBeTruthy();
  });

  it("links to the PlayStation games not found in the catalog", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withPsn({ unmatchedCount: 2 }));
    });
    const region = await playstation();

    const link = within(region).getByRole("link", { name: "Not found in catalog: 2" });
    expect(link.getAttribute("href")).toBe("/connections/unmatched?source=psn");
  });
});

const entry = (fields: object) => ({
  gameId: "1",
  status: "playing",
  rating: null,
  note: "",
  addedAt: "2026-11-10T10:00:00.000Z",
  updatedAt: "2026-11-10T10:00:00.000Z",
  playtime: null,
  trophies: [],
  ...fields,
});

describe("hours and trophies on the game page", () => {
  it("adds up two services and names each one's share", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          playtime: {
            minutes: 3120,
            since: "2026-11-10",
            bySource: [
              { provider: "steam", minutes: 1860 },
              { provider: "psn", minutes: 1260 },
            ],
          },
        }),
      );
    });

    expect(await screen.findByText("52 h")).toBeTruthy();
    expect(screen.getByText("Steam 31 h · PlayStation 21 h")).toBeTruthy();
  });

  it("names PlayStation when it is the only source", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          playtime: {
            minutes: 1860,
            since: "2026-11-11",
            bySource: [{ provider: "psn", minutes: 1860 }],
          },
        }),
      );
    });

    expect(await screen.findByText("31 h on PlayStation")).toBeTruthy();
  });

  it("shows the trophies, with the platinum, and reads them out in words", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            {
              provider: "psn",
              name: "God of War",
              platform: "PS5",
              earned: 23,
              total: 50,
              progress: 46,
              platinum: true,
            },
          ],
        }),
      );
    });

    const line = await screen.findByText("Trophies: 23 of 50 · 46% · platinum");
    expect(line.getAttribute("aria-label")).toBe("Trophies: 23 of 50, 46 percent, platinum");
  });

  it("gives each set of a collection its own line by name", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            {
              provider: "psn",
              name: "Uncharted 2",
              platform: "PS4",
              earned: 5,
              total: 60,
              progress: 8,
              platinum: false,
            },
            {
              provider: "psn",
              name: "Uncharted 3",
              platform: "PS4",
              earned: 0,
              total: 50,
              progress: 0,
              platinum: false,
            },
          ],
        }),
      );
    });

    expect(await screen.findByText("Trophies Uncharted 2: 5 of 60 · 8%")).toBeTruthy();
    expect(screen.getByText("Trophies Uncharted 3: 0 of 50 · 0%")).toBeTruthy();
  });

  it("tells sets of one game apart by platform", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            {
              provider: "psn",
              name: "Ghost",
              platform: "PS4",
              earned: 10,
              total: 50,
              progress: 20,
              platinum: false,
            },
            {
              provider: "psn",
              name: "Ghost",
              platform: "PS5",
              earned: 50,
              total: 50,
              progress: 100,
              platinum: true,
            },
          ],
        }),
      );
    });

    expect(await screen.findByText("Trophies PS4: 10 of 50 · 20%")).toBeTruthy();
    expect(screen.getByText("Trophies PS5: 50 of 50 · 100% · platinum")).toBeTruthy();
  });
});

describe("Steam achievements on the game page", () => {
  const steamSet = (fields: object) => ({
    provider: "steam",
    setId: "620",
    name: "Portal 2",
    platform: "",
    earned: 35,
    total: 51,
    progress: 68,
    platinum: false,
    ...fields,
  });

  it("links the achievements to their list, read out in words", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(entry({ trophies: [steamSet({})] }));
    });

    const link = await screen.findByRole("link", { name: "Achievements: 35 of 51, 68 percent" });
    expect(link.textContent).toBe("Achievements: 35 of 51 · 68%");
    expect(link.getAttribute("href")).toBe("#achievements");
  });

  it("gives a game only from Steam an achievement section and no trophy one", async () => {
    let api!: Api;
    await open("/games/1", (fake) => {
      api = fake;
      fake.library.entry.mockResolvedValue(entry({ trophies: [steamSet({})] }));
    });

    await screen.findByText("Achievements: 35 of 51 · 68%");
    expect(screen.queryByRole("heading", { name: "Trophies" })).toBeNull();
    expect(api.connections.achievements).toHaveBeenCalled();
  });

  it("puts the trophies first for a game from both services", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            steamSet({ name: "God of War", earned: 40, total: 60, progress: 66 }),
            {
              provider: "psn",
              name: "God of War",
              platform: "PS4",
              earned: 23,
              total: 50,
              progress: 46,
              platinum: true,
            },
          ],
        }),
      );
    });

    const trophies = await screen.findByText("Trophies: 23 of 50 · 46% · platinum");
    const achievements = screen.getByText("Achievements: 40 of 60 · 66%");
    expect(trophies.closest("a")).not.toBeNull();
    expect(
      trophies.compareDocumentPosition(achievements) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("names each Steam app bound to one game", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            steamSet({ setId: "220", name: "Half-Life 2" }),
            steamSet({
              setId: "380",
              name: "Half-Life 2: Episode One",
              earned: 0,
              total: 13,
              progress: 0,
            }),
          ],
        }),
      );
    });

    const first = await screen.findByText("Achievements in Half-Life 2: 35 of 51 · 68%");
    expect(first.closest("a")?.getAttribute("href")).toBe("#achievements-220");
    expect(
      screen
        .getByText("Achievements in Half-Life 2: Episode One: 0 of 13 · 0%")
        .closest("a")
        ?.getAttribute("href"),
    ).toBe("#achievements-380");
  });
});

describe("the PlayStation token", () => {
  it("shows when the token runs out on the keys page", async () => {
    await open("/settings/keys", (api) => {
      api.admin.listKeys.mockResolvedValue({
        igdb: "stored",
        steam: "stored",
        psn: "stored",
        psnToken: { expiresAt: "2027-01-10T12:00:00.000Z", refused: false },
      });
    });

    expect(await screen.findByText("Expires around January 10")).toBeTruthy();
  });

  it("asks for the token with a hint on where to get it", async () => {
    const { api, user } = await open("/settings/keys");
    await user.click(await screen.findByRole("button", { name: "Set: PlayStation" }));
    await user.type(screen.getByLabelText("NPSSO token"), "token-value");
    expect(screen.getByText(/ca\.account\.sony\.com\/api\/v1\/ssocookie/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(api.admin.setPsnToken).toHaveBeenCalledWith({ npsso: "token-value" });
  });

  it("warns the admin on the home screen, and hides the warning on request", async () => {
    const { user } = await open("/", (api) => {
      api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      api.admin.notices.mockResolvedValue({
        psnToken: { expiresAt: "2026-11-15T12:00:00.000Z", refused: false },
      });
    });

    const notice = await screen.findByRole("region", { name: "PlayStation token" });
    expect(within(notice).getByText("The PlayStation token expires November 15.")).toBeTruthy();
    await user.click(within(notice).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "PlayStation token" })).toBeNull();
  });

  it("keeps the warning hidden until the next sign-in", async () => {
    const prepare = (api: Api) => {
      api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      api.admin.notices.mockResolvedValue({
        psnToken: { expiresAt: "2026-11-15T12:00:00.000Z", refused: false },
      });
    };
    const { user } = await open("/", prepare);
    const notice = await screen.findByRole("region", { name: "PlayStation token" });
    await user.click(within(notice).getByRole("button", { name: "Hide" }));
    cleanup();

    await open("/", prepare);
    await screen.findByRole("heading", { name: "My games" });
    expect(screen.queryByRole("region", { name: "PlayStation token" })).toBeNull();
    cleanup();

    forgetHiddenNotice();
    await open("/", prepare);
    expect(await screen.findByRole("region", { name: "PlayStation token" })).toBeTruthy();
  });

  it("shows a refusal even after the date warning was hidden", async () => {
    const { user } = await open("/", (fake) => {
      fake.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      fake.admin.notices.mockResolvedValue({
        psnToken: { expiresAt: "2026-11-15T12:00:00.000Z", refused: false },
      });
    });
    const notice = await screen.findByRole("region", { name: "PlayStation token" });
    await user.click(within(notice).getByRole("button", { name: "Hide" }));
    cleanup();

    await open("/", (fake) => {
      fake.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      fake.admin.notices.mockResolvedValue({
        psnToken: { expiresAt: "2026-11-15T12:00:00.000Z", refused: true },
      });
    });
    expect(await screen.findByText("Sony no longer accepts the PlayStation token.")).toBeTruthy();
  });

  it("never asks the server for the warning on a member's screen", async () => {
    const { api } = await open(
      "/",
      (fake) => {
        fake.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      },
      MEMBER,
    );

    await screen.findByRole("main");
    expect(api.admin.notices).not.toHaveBeenCalled();
  });
});
