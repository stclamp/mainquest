import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { ORPCError } from "@orpc/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHiddenNotice } from "./admin/hidden-notice.js";
import { ADMIN, createFakeApi, NO_GAMES, NO_XBOX_SIGN_IN, STEAM_CARD } from "./auth/fake-api.js";
import type { SessionUser } from "./auth/session.js";
import { setLanguage } from "./i18n.js";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const CONNECTION = {
  id: "x1",
  status: "ok",
  profile: "MossyFern4821",
  displayName: "MossyFern4821",
  avatarUrl: null,
  syncedAt: "2026-12-10T12:20:00.000Z",
  progress: null,
  gameCount: 101,
  unmatchedCount: 0,
  firstSnapshotDate: "2026-12-10",
  nextSyncAt: null,
};

const withXbox = (fields: object | null, card: object = {}) => ({
  cards: [
    STEAM_CARD,
    {
      provider: "xbox",
      available: true,
      ...card,
      connection: fields === null ? null : { ...CONNECTION, ...fields },
    },
  ],
  timeZone: "Europe/Kyiv",
});

const KEYS = { igdb: "stored", steam: "stored", psn: "missing", psnToken: null };

const WAITING = {
  ...NO_XBOX_SIGN_IN,
  state: "waiting",
  userCode: "G85LKMWZ",
  verificationUri: "https://www.microsoft.com/link",
  expiresAt: "2026-12-10T13:15:00.000Z",
};

const SIGNED_IN = {
  ...NO_XBOX_SIGN_IN,
  state: "signed_in",
  gamertag: "QuietComet7731",
  signedInAt: "2026-12-10T12:00:00.000Z",
};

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
  return { api, user: userEvent.setup() };
}

const xbox = () => screen.findByRole("region", { name: "Xbox" });

beforeEach(async () => {
  await setLanguage("en");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T13:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  forgetHiddenNotice();
});

describe("the Xbox card", () => {
  it("refuses text that can't be a gamertag before asking the server", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox(null));
    });
    const region = await xbox();
    await user.type(within(region).getByLabelText("Gamertag"), "no_underscores");
    await user.click(within(region).getByRole("button", { name: "Connect" }));

    expect(within(region).getByText(/1 to 15 Latin letters, digits and spaces/)).toBeTruthy();
    expect(api.connections.connect).not.toHaveBeenCalled();
  });

  it("connects a gamertag with its number", async () => {
    const { api, user } = await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox(null));
      fake.connections.connect.mockResolvedValue({ ...CONNECTION, status: "pending" });
    });
    const region = await xbox();
    await user.type(within(region).getByLabelText("Gamertag"), "MossyFern#4821");
    await user.click(within(region).getByRole("button", { name: "Connect" }));

    expect(api.connections.connect).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "xbox", profile: "MossyFern#4821" }),
    );
  });

  it("explains a private game history in Xbox's words", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox({ status: "private" }));
    });
    const region = await xbox();

    expect(within(region).getByText(/Your game history is private/)).toBeTruthy();
  });

  it("says the admin hasn't signed in, and that a lost sign-in stops updates", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox(null, { available: false }));
    });
    expect(within(await xbox()).getByText(/hasn't signed in to an Xbox account/)).toBeTruthy();
    cleanup();

    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox({ status: "key_expired" }));
    });
    const region = await xbox();
    expect(
      within(region).getByText(/Xbox isn't updating: the admin needs to sign in/),
    ).toBeTruthy();
    expect(within(region).getByRole("link", { name: "API keys" })).toBeTruthy();
  });

  it("links to the Xbox games not found in the catalog", async () => {
    await open("/connections", (fake) => {
      fake.connections.list.mockResolvedValue(withXbox({ unmatchedCount: 3 }));
    });
    const link = within(await xbox()).getByRole("link", { name: "Not found in catalog: 3" });

    expect(link.getAttribute("href")).toBe("/connections/unmatched?source=xbox");
  });
});

describe("the Xbox sign-in on the keys page", () => {
  it("shows a code to type at microsoft.com/link, and moves focus to it", async () => {
    const { api, user } = await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({ ...KEYS, xbox: NO_XBOX_SIGN_IN });
      fake.admin.xboxSignIn.mockResolvedValue(WAITING);
    });
    await user.click(await screen.findByRole("button", { name: "Sign in: Xbox" }));

    const code = await screen.findByText("G85LKMWZ");
    expect(code.getAttribute("aria-label")).toBe("G 8 5 L K M W Z");
    await waitFor(() => {
      expect(document.activeElement).toBe(code);
    });
    const link = screen.getByRole("link", { name: "microsoft.com/link" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("Waiting for sign-in…")).toBeTruthy();
    expect(api.admin.xboxSignIn).toHaveBeenCalledOnce();
  });

  it("copies the code and says so", async () => {
    const { user } = await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({ ...KEYS, xbox: WAITING });
    });
    await user.click(await screen.findByRole("button", { name: "Copy code" }));

    expect(await screen.findByText("Code copied")).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe("G85LKMWZ");
  });

  it("gives focus back to the sign-in button on cancel", async () => {
    const { api, user } = await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({ ...KEYS, xbox: WAITING });
    });
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    const button = await screen.findByRole("button", { name: "Sign in: Xbox" });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
    expect(api.admin.xboxSignInCancel).toHaveBeenCalledOnce();
    expect(screen.queryByText("G85LKMWZ")).toBeNull();
  });

  it("names the account once signed in, with an offer to sign in again", async () => {
    await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({ ...KEYS, xbox: SIGNED_IN });
    });

    expect(await screen.findByText("Signed in as QuietComet7731 · since December 10")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in again: Xbox" })).toBeTruthy();
  });

  it("says the code ran out and the account had no profile", async () => {
    await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({
        ...KEYS,
        xbox: { ...NO_XBOX_SIGN_IN, problem: "expired" },
      });
    });
    expect(await screen.findByText("The code expired.")).toBeTruthy();
    cleanup();

    await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({
        ...KEYS,
        xbox: { ...NO_XBOX_SIGN_IN, problem: "no_profile" },
      });
    });
    expect(await screen.findByText(/This account has no Xbox profile/)).toBeTruthy();
  });

  it("shows a lost sign-in as an error", async () => {
    await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({
        ...KEYS,
        xbox: { ...NO_XBOX_SIGN_IN, state: "revoked" },
      });
    });
    expect(await screen.findByText("Sign-in is no longer valid. Sign in again")).toBeTruthy();
    cleanup();

    await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({
        ...KEYS,
        xbox: { ...NO_XBOX_SIGN_IN, state: "client_disabled" },
      });
    });
    expect(await screen.findByText(/Microsoft disabled this sign-in method/)).toBeTruthy();
  });

  it("says Microsoft didn't answer when the code doesn't come", async () => {
    const { user } = await open("/settings/keys", (fake) => {
      fake.admin.listKeys.mockResolvedValue({ ...KEYS, xbox: NO_XBOX_SIGN_IN });
      fake.admin.xboxSignIn.mockRejectedValue(new ORPCError("XBOX_UNREACHABLE", { status: 502 }));
    });
    await user.click(await screen.findByRole("button", { name: "Sign in: Xbox" }));

    expect(await screen.findByText("Microsoft didn't answer. Try again")).toBeTruthy();
  });
});

describe("the Xbox warning for the admin", () => {
  it("says the sign-in was lost, and hides on request", async () => {
    const { user } = await open("/", (api) => {
      api.library.counts.mockResolvedValue({ ...NO_GAMES, all: 1, playing: 1 });
      api.admin.notices.mockResolvedValue({ psnToken: null, xboxSignIn: "revoked" });
    });

    const notice = await screen.findByRole("region", { name: "Xbox sign-in" });
    expect(within(notice).getByText("The Xbox sign-in is no longer valid.")).toBeTruthy();
    expect(within(notice).getByRole("link", { name: "Sign in again in API keys" })).toBeTruthy();
    await user.click(within(notice).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "Xbox sign-in" })).toBeNull();
  });
});

describe("Xbox on the game page", () => {
  const entry = (fields: object) => ({
    gameId: "1",
    status: "playing",
    rating: null,
    note: "",
    addedAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    playtime: null,
    trophies: [],
    ...fields,
  });
  const XBOX_SUMMARY = {
    provider: "xbox",
    setId: "1293410000",
    name: "Forza Horizon 4",
    platform: "",
    earned: 14,
    total: 50,
    progress: 28,
    platinum: false,
  };

  it("names each service's share of the hours", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          playtime: {
            minutes: 2580,
            since: null,
            bySource: [
              { provider: "steam", minutes: 1860 },
              { provider: "xbox", minutes: 720 },
            ],
          },
        }),
      );
    });
    const region = await screen.findByRole("region", { name: "My progress" });

    expect(within(region).getByText("Steam 31 h · Xbox 12 h")).toBeTruthy();
  });

  it("lists Steam, PlayStation and Xbox in that order, under one title", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          trophies: [
            XBOX_SUMMARY,
            { ...XBOX_SUMMARY, provider: "psn", setId: "NPWR1", platform: "PS5" },
            { ...XBOX_SUMMARY, provider: "steam", setId: "620" },
          ],
        }),
      );
    });
    const region = await screen.findByRole("region", { name: "My progress" });

    expect(within(region).getByText("Trophies and achievements")).toBeTruthy();
    const names = within(region)
      .getAllByRole("link", { name: /: 14 of 50/ })
      .map((link) => link.getAttribute("aria-label")?.split(":")[0]);
    expect(names).toEqual(["Steam", "PlayStation 5", "Xbox"]);
  });

  it("names Xbox as the only source of hours, and its achievements", async () => {
    await open("/games/1", (api) => {
      api.library.entry.mockResolvedValue(
        entry({
          playtime: { minutes: 720, since: null, bySource: [{ provider: "xbox", minutes: 720 }] },
          trophies: [XBOX_SUMMARY],
        }),
      );
    });
    const region = await screen.findByRole("region", { name: "My progress" });

    expect(within(region).getByText("on Xbox")).toBeTruthy();
    expect(within(region).getByText("Achievements")).toBeTruthy();
    const line = within(region).getByRole("link", { name: /^Xbox: 14 of 50/ });
    expect(line.getAttribute("href")).toBe("#achievements");
  });

  it("shows the points of an achievement in its details", async () => {
    const { user } = await open("/games/1?tab=achievements", (api) => {
      api.library.entry.mockResolvedValue(entry({ trophies: [XBOX_SUMMARY] }));
      api.connections.achievements.mockResolvedValue({
        sets: [
          {
            id: "1293410000",
            provider: "xbox",
            name: "Forza Horizon 4",
            platform: "",
            earned: 1,
            total: 1,
            state: "ready",
            refreshing: false,
            groups: [
              {
                id: "default",
                name: null,
                achievements: [
                  {
                    id: "1",
                    type: null,
                    hidden: false,
                    name: "Welcome to the Horizon Festival!",
                    detail: "Complete the Horizon Festival introduction",
                    iconUrl: "/api/connections/trophy-icon/abc",
                    earned: true,
                    earnedAt: "2026-12-01T10:00:00.000Z",
                    rate: 62.6,
                    points: 10,
                  },
                ],
              },
            ],
          },
        ],
      });
    });
    const region = await screen.findByRole("region", { name: "Achievements" });
    const [tile] = await within(region).findAllByRole("button", { name: /^Welcome/ });
    expect(tile?.getAttribute("aria-label")).toBe(
      "Welcome to the Horizon Festival!, 10 G, 62.6% of players have it, earned December 1",
    );
    if (tile) await user.click(tile);

    const details = within(region).getByRole("complementary", { name: "Details" });
    expect(within(details).getByText("10 G · 62.6% of players have it")).toBeTruthy();
  });
});
