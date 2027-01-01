import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { ORPCError } from "@orpc/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHiddenNotice } from "./admin/hidden-notice.js";
import { createFakeApi, MEMBER, STEAM_CARD } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { createAppRouter } from "./router.js";

type Api = ReturnType<typeof createFakeApi>;

const CODE = "0123456789abcdef0123456789abcdef";

const CONNECTION = {
  id: "e1",
  status: "ok",
  profile: "QuietComet",
  displayName: "QuietComet",
  avatarUrl: null,
  syncedAt: "2027-01-01T12:20:00.000Z",
  progress: null,
  gameCount: 0,
  unmatchedCount: 0,
  firstSnapshotDate: null,
  nextSyncAt: null,
  signedInAt: "2027-01-01T12:00:00.000Z",
  signInDisabled: false,
};

const withEpic = (fields: object | null) => ({
  cards: [
    STEAM_CARD,
    {
      provider: "epic",
      available: true,
      connection: fields === null ? null : { ...CONNECTION, ...fields },
    },
  ],
  timeZone: "Europe/Kyiv",
});

async function open(path: string, connection: object | null, prepare?: (api: Api) => void) {
  const api = createFakeApi({ user: MEMBER });
  api.connections.list.mockResolvedValue(withEpic(connection));
  prepare?.(api);
  const queryClient = new QueryClient();
  queryClient.setQueryData(["library", "view"], {
    view: "grid6",
    showNames: false,
    diaryView: "feed",
  });
  const history = createMemoryHistory({ initialEntries: [path] });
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

const epic = () => screen.findByRole("region", { name: "Epic Games" });

/** Pastes `text` into the card's field and presses "Connect". */
async function submit(user: ReturnType<typeof userEvent.setup>, text: string) {
  const region = await epic();
  const field = within(region).getByLabelText<HTMLTextAreaElement>("Paste it here");
  await user.click(field);
  await user.paste(text);
  await user.click(within(region).getByRole("button", { name: "Connect" }));
  return { region, field };
}

beforeEach(async () => {
  await setLanguage("en");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T13:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  forgetHiddenNotice();
});

describe("the Epic Games card", () => {
  it("shows both steps at once and says what the server keeps", async () => {
    await open("/connections", null);
    const region = await epic();

    expect(within(region).getAllByRole("listitem")).toHaveLength(2);
    const link = within(region).getByRole("link", { name: /^Open Epic sign-in/ });
    expect(link.getAttribute("target")).toBe("_blank");
    const url = new URL(link.getAttribute("href") ?? "");
    expect(url.origin + url.pathname).toBe("https://www.epicgames.com/id/login");
    expect(url.searchParams.get("redirectUrl")).toMatch(
      /^https:\/\/www\.epicgames\.com\/id\/api\/redirect\?clientId=[0-9a-f]{32}&responseType=code$/,
    );
    expect(within(region).getByText(/keep your Epic sign-in, encrypted/)).toBeTruthy();
  });

  it("connects with the whole text of the page, sending only the code", async () => {
    const { api, user } = await open("/connections", null, (fake) => {
      fake.connections.connectEpic.mockResolvedValue({ ...CONNECTION, status: "pending" });
    });
    await submit(user, JSON.stringify({ authorizationCode: CODE, sid: "private" }, null, 2));

    expect(api.connections.connectEpic).toHaveBeenCalledWith(
      expect.objectContaining({ text: CODE }),
    );
  });

  it.each([
    ["hello", /doesn't look like the text from Epic's page/],
    ['{"authorizationCode":null}', /You're not signed in to Epic/],
  ])("refuses %s under the field without asking the server", async (text, message) => {
    const { api, user } = await open("/connections", null);
    const { region, field } = await submit(user, text);

    const error = within(region).getByText(message);
    expect(field.getAttribute("aria-describedby")).toBe(error.id);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(text);
    expect(api.connections.connectEpic).not.toHaveBeenCalled();
  });

  it.each([
    [new ORPCError("CODE_EXPIRED", { status: 409 }), /This code no longer works/],
    [
      new ORPCError("OTHER_ACCOUNT", { status: 409, data: { name: "MossyFern" } }),
      /another Epic account: MossyFern/,
    ],
    [new ORPCError("EPIC_UNREACHABLE", { status: 502 }), "Epic didn't answer. Try again"],
    [new ORPCError("SIGN_IN_DISABLED", { status: 409 }), /A newer MainQuest version is needed/],
    [new Error("offline"), "Didn't work. Try again"],
  ])("explains a refusal: %s", async (error, message) => {
    const { user } = await open("/connections", null, (fake) => {
      fake.connections.connectEpic.mockRejectedValue(error);
    });
    const { region, field } = await submit(user, CODE);

    expect(await within(region).findByText(message)).toBeTruthy();
    expect(field.value).toBe(CODE);
  });

  it("asks to sign in again once the sign-in ended, with nothing to sync until then", async () => {
    await open("/connections", { status: "signed_out" });
    const region = await epic();

    expect(within(region).getByText(/Your sign-in no longer works/)).toBeTruthy();
    expect(within(region).getByLabelText("Paste it here")).toBeTruthy();
    expect(within(region).queryByRole("button", { name: "Sync now" })).toBeNull();
    expect(within(region).getByRole("button", { name: "Disconnect" })).toBeTruthy();
  });

  it("offers no field when Epic turned off this way of signing in", async () => {
    await open("/connections", { status: "signed_out", signInDisabled: true });
    const region = await epic();

    expect(within(region).getByText(/Epic disabled this sign-in method/)).toBeTruthy();
    expect(within(region).queryByLabelText("Paste it here")).toBeNull();
  });

  it("says the sign-in goes from the server on a disconnect", async () => {
    const { user } = await open("/connections", {});
    await user.click(within(await epic()).getByRole("button", { name: "Disconnect" }));

    expect(
      within(screen.getByRole("dialog")).getByText(/sign-in will be deleted from the server/),
    ).toBeTruthy();
  });
});

describe("the notice of an ended Epic sign-in", () => {
  const notice = () => screen.queryByRole("region", { name: "Epic Games sign-in" });

  it("shows to the person above My games, and leads to the card", async () => {
    await open("/", { status: "signed_out" });
    const region = await screen.findByRole("region", { name: "Epic Games sign-in" });

    expect(within(region).getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe(
      "/connections",
    );
  });

  it("stays hidden for this sign-in, and comes back for the next one that ends", async () => {
    const { user } = await open("/", { status: "signed_out" });
    // The screen of an empty collection takes the place of the one shown while it loads.
    await screen.findByRole("link", { name: "Connect your library" });
    const region = await screen.findByRole("region", { name: "Epic Games sign-in" });
    await user.click(within(region).getByRole("button", { name: "Hide" }));
    expect(notice()).toBeNull();
    cleanup();

    await open("/", { status: "signed_out" });
    expect(notice()).toBeNull();
    cleanup();

    await open("/", { status: "signed_out", signedInAt: "2027-02-01T12:00:00.000Z" });
    expect(await screen.findByRole("region", { name: "Epic Games sign-in" })).toBeTruthy();
  });

  it("doesn't show while the sign-in works", async () => {
    await open("/", {});
    expect(notice()).toBeNull();
  });
});

describe("Epic Games on the game page", () => {
  const SUMMARY = {
    provider: "epic",
    setId: "ns1",
    name: "PC Building Simulator",
    platform: "",
    earned: 1,
    total: 2,
    progress: 50,
    platinum: false,
  };
  const entry = (trophies: object[]) => ({
    gameId: "1",
    status: "playing",
    rating: null,
    note: "",
    addedAt: "2027-01-01T10:00:00.000Z",
    updatedAt: "2027-01-01T10:00:00.000Z",
    playtime: null,
    trophies,
  });
  const achievement = (fields: object) => ({
    type: null,
    hidden: false,
    detail: "",
    iconUrl: null,
    earned: false,
    earnedAt: null,
    rate: 3,
    points: 15,
    ...fields,
  });
  const set = (fields: object) => ({
    id: "ns1",
    provider: "epic",
    name: "PC Building Simulator",
    platform: "",
    earned: 1,
    total: 2,
    state: "ready",
    refreshing: false,
    groups: [
      {
        id: "default",
        name: null,
        achievements: [
          achievement({
            id: "a",
            name: "Thermal paste",
            detail: "Apply thermal paste",
            earned: true,
            earnedAt: "2026-12-01T10:00:00.000Z",
          }),
          achievement({ id: "b", name: "Toast!", detail: "Drink at every occasion", hidden: true }),
        ],
      },
    ],
    ...fields,
  });

  it("lists Epic Games last in the strip", async () => {
    await open("/games/1", null, (api) => {
      api.library.entry.mockResolvedValue(
        entry([SUMMARY, { ...SUMMARY, provider: "xbox" }, { ...SUMMARY, provider: "steam" }]),
      );
    });
    const region = await screen.findByRole("region", { name: "My progress" });
    const names = within(region)
      .getAllByRole("link", { name: /: 1 of 2/ })
      .map((link) => link.getAttribute("aria-label")?.split(":")[0]);
    expect(names).toEqual(["Steam", "Xbox", "Epic Games"]);
  });

  it("shows XP and rarity in the details, and a hidden one's text on request", async () => {
    const { user } = await open("/games/1?tab=achievements", null, (api) => {
      api.library.entry.mockResolvedValue(entry([SUMMARY]));
      api.connections.achievements.mockResolvedValue({ sets: [set({})] });
    });
    const region = await screen.findByRole("region", { name: "Achievements" });
    const [tile] = await within(region).findAllByRole("button", { name: /^Thermal paste/ });
    if (tile) await user.click(tile);
    const details = within(region).getByRole("complementary", { name: "Details" });
    expect(within(details).getByText("15 XP · 3.0% of players have it")).toBeTruthy();
    expect(within(details).getByText("Apply thermal paste")).toBeTruthy();

    await user.click(within(region).getByRole("button", { name: /^Hidden achievement/ }));
    expect(within(details).queryByText("Drink at every occasion")).toBeNull();
    await user.click(within(details).getByRole("button", { name: "Reveal hidden achievement" }));
    expect(within(details).getByText("Drink at every occasion")).toBeTruthy();
  });

  it("names Epic Games when its list didn't come", async () => {
    await open("/games/1?tab=achievements", null, (api) => {
      api.library.entry.mockResolvedValue(entry([SUMMARY]));
      api.connections.achievements.mockResolvedValue({
        sets: [set({ state: "failed", groups: [] })],
      });
    });
    expect(
      await screen.findByText("Epic Games didn't answer. We'll try again tonight"),
    ).toBeTruthy();
  });
});
