import { achievementSummary, connection, importItem, job, playtimeSnapshot } from "@mainquest/db";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const IGDB_KEYS = { igdbClientId: "client", igdbClientSecret: "secret" };
const DEVICE_CODE = "device-code-secret-0123456789";
const XUID = "2533274800000001";
const AUTHORIZATION = "XBL3.0 x=1234;xsts-token";
const AVATAR = "https://images-eds-ssl.xboxlive.com/image?url=avatar0123";
let png: Buffer;

beforeAll(async () => {
  png = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#107c10" } })
    .png()
    .toBuffer();
});

const FORZA = "2079757188";
const HALO = "1144039928";
const FABLE = "1297287153";
const WITCHER = "1030441102";
const BEAMNG = "2058206598";

interface RawTitle {
  titleId: string;
  name: string;
  type: string;
  devices: string[];
  productId: string | null;
  titleHistory: { lastTimePlayed: string };
  achievement: {
    currentAchievements: number;
    totalAchievements: number;
    currentGamerscore: number;
    totalGamerscore: number;
  };
}

const title = (
  titleId: string,
  name: string,
  devices: string[],
  productId: string | null,
  lastPlayed: string,
  [current, gamerscore, total]: [number, number, number],
): RawTitle => ({
  titleId,
  name,
  type: "Game",
  devices,
  productId,
  titleHistory: { lastTimePlayed: lastPlayed },
  // Microsoft gives 0 here for most started games, so the total is never read from it.
  achievement: {
    currentAchievements: current,
    totalAchievements: 0,
    currentGamerscore: gamerscore,
    totalGamerscore: total,
  },
});

/** A current game's list as contract 4 gives it, the first `earned` unlocked. */
function modernList(count: number, earned: number, language: "en" | "ru") {
  return Array.from({ length: count }, (_, index) => {
    const id = String(index + 1);
    const has = index < earned;
    return {
      id,
      name:
        index === 0
          ? language === "ru"
            ? "[ru] Welcome to the Horizon Festival!"
            : "Welcome to Horizon"
          : `${language === "ru" ? "[ru] Achievement" : "Achievement"} ${id}`,
      progressState: has ? "Achieved" : "NotStarted",
      progression: {
        requirements: [],
        timeUnlocked: has ? "2026-05-19T21:44:20.8930000Z" : "0001-01-01T00:00:00.0000000Z",
      },
      mediaAssets: [
        { name: id, type: "Icon", url: `https://images-eds-ssl.xboxlive.com/image?url=icon${id}` },
      ],
      isSecret: index === count - 1,
      description: index === count - 1 ? "" : `Do thing ${id}`,
      lockedDescription: `Hint ${id}`,
      rewards: [{ value: "10", type: "Gamerscore", valueType: "Int" }],
      rarity: { currentCategory: "Common", currentPercentage: 62.6 },
    };
  });
}

/** An Xbox 360 game's list as contract 3 gives it. */
function list360(count: number, earned: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    titleId: Number(FABLE),
    name: `Fable ${String(index + 1)}`,
    unlocked: index < earned,
    isSecret: false,
    gamerscore: 20,
    imageId: 38 + index,
    description: `Fable feat ${String(index + 1)}`,
    lockedDescription: "Locked",
    timeUnlocked: "2009-11-15T00:00:00.0000000Z",
  }));
}

// IGDB files Xbox games under the Microsoft Store's product ID, sources 11 and 54 (2026-12-10).
const CATALOG = [
  { id: 1, name: "Forza Horizon 6", url: "https://www.igdb.com/games/forza-horizon-6" },
  { id: 2, name: "Halo: The Master Chief Collection", url: "https://www.igdb.com/games/halo-mcc" },
  { id: 3, name: "The Witcher 3: Wild Hunt", url: "https://www.igdb.com/games/the-witcher-3" },
  { id: 4, name: "The Witcher 3: Wild Hunt - Complete", url: "https://www.igdb.com/games/tw3-ce" },
  { id: 5, name: "Fable II", url: "https://www.igdb.com/games/fable-ii" },
];
const XBOX_LINKS: Record<string, { game: number; source: number }[]> = {
  "9NHDKFH6PF6Q": [{ game: 1, source: 11 }],
  "9MT8PTGVHX2P": [
    { game: 2, source: 11 },
    { game: 2, source: 54 },
  ],
  // Two editions IGDB keeps as games of their own: the ID says nothing for sure.
  BRRC2BP0G9P0: [
    { game: 3, source: 11 },
    { game: 4, source: 54 },
  ],
};

interface Microsoft {
  /** The admin typed the code at microsoft.com/link. */
  authorized: boolean;
  /** The account has no Xbox profile. */
  noProfile: boolean;
  /** Xbox Live is down right after the sign-in. */
  xstsDown: boolean;
  /** What Microsoft answers a refresh with, instead of new tokens. */
  refreshError: string | undefined;
  issued: number;
  refreshesWith: string[];
  profiles: Record<string, number>;
  titles: RawTitle[];
  minutes: Record<string, string>;
  lists: Record<string, { en: unknown[]; ru: unknown[] }>;
  /** Answer `429` with this many seconds to wait, to requests whose address has `rateLimitOn`. */
  retryAfter: number | undefined;
  rateLimitOn: string;
}

let ms: Microsoft;
let clock: Date;
let server: TestServer;
let cookie: string;

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === "string" ? init.body : "";
}

function answerIgdb(url: string, query: string): Response {
  if (url.endsWith("/external_games")) {
    const sources = /external_game_source = \(([\d,]+)\)/u.exec(query)?.[1] ?? "";
    if (sources !== "11,54") return Response.json([]);
    const uids = [...query.matchAll(/"([A-Z0-9]+)"/gu)].map(([, uid]) => uid ?? "");
    return Response.json(
      uids.flatMap((uid) =>
        (XBOX_LINKS[uid] ?? []).map(({ game, source }, index) => ({
          id: 100 * game + index,
          game,
          uid,
          external_game_source: source,
        })),
      ),
    );
  }
  const ids = /where id = \(([\d,]+)\)/u.exec(query);
  if (ids) {
    const wanted = new Set((ids[1] ?? "").split(",").map(Number));
    return Response.json(CATALOG.filter(({ id }) => wanted.has(id)));
  }
  const search = /search "([^"]+)"/u.exec(query);
  if (search) {
    const term = (search[1] ?? "").toLowerCase();
    return Response.json(CATALOG.filter(({ name }) => name.toLowerCase() === term));
  }
  return Response.json([]);
}

function answerMicrosoft(url: URL, init: RequestInit | undefined): Response {
  const form = new URLSearchParams(bodyOf(init));
  if (url.pathname.endsWith("/oauth20_connect.srf")) {
    return Response.json({
      user_code: "G85LKMWZ",
      device_code: DEVICE_CODE,
      verification_uri: "https://www.microsoft.com/link",
      expires_in: 900,
      interval: 5,
    });
  }
  if (url.pathname.endsWith("/oauth20_token.srf")) {
    if (form.get("grant_type") === "refresh_token") {
      ms.refreshesWith.push(form.get("refresh_token") ?? "");
      if (ms.refreshError !== undefined) {
        return Response.json({ error: ms.refreshError }, { status: 400 });
      }
    } else if (!ms.authorized) {
      return Response.json({ error: "authorization_pending" }, { status: 400 });
    }
    ms.issued += 1;
    return Response.json({
      access_token: `access-${String(ms.issued)}`,
      refresh_token: `refresh-token-${String(ms.issued)}-secret`,
      expires_in: 86_400,
    });
  }
  if (url.hostname === "user.auth.xboxlive.com") return Response.json({ Token: "user-token" });
  if (url.hostname === "xsts.auth.xboxlive.com") {
    if (ms.xstsDown) return new Response("", { status: 503 });
    if (ms.noProfile) {
      return Response.json(
        { Identity: "0", XErr: 2148916233, Message: "", Redirect: "https://start.ui.xboxlive.com" },
        { status: 401 },
      );
    }
    return Response.json({
      Token: "xsts-token",
      NotAfter: new Date(clock.getTime() + 16 * 3600_000).toISOString(),
      DisplayClaims: { xui: [{ uhs: "1234", gtg: "QuietComet7731", xid: "1" }] },
    });
  }
  if (new Headers(init?.headers).get("authorization") !== AUTHORIZATION) {
    return new Response(null, { status: 401 });
  }
  if (ms.retryAfter !== undefined && url.href.includes(ms.rateLimitOn)) {
    return new Response(null, { status: 429, headers: { "Retry-After": String(ms.retryAfter) } });
  }
  const profile = /\/users\/gt\(([^)]+)\)\/profile\/settings$/u.exec(url.pathname);
  if (profile) {
    const gamertag = decodeURIComponent(profile[1] ?? "");
    const gamerscore = ms.profiles[gamertag];
    if (gamerscore === undefined) {
      return Response.json(
        { code: 28, StatusCode: 404, source: "Profile", description: "No data" },
        { status: 404 },
      );
    }
    return Response.json({
      profileUsers: [
        {
          id: XUID,
          settings: [
            { id: "Gamertag", value: gamertag },
            { id: "Gamerscore", value: String(gamerscore) },
            { id: "GameDisplayPicRaw", value: AVATAR },
          ],
        },
      ],
    });
  }
  if (url.hostname === "titlehub.xboxlive.com") return Response.json({ titles: ms.titles });
  if (url.hostname === "userstats.xboxlive.com") {
    const asked = JSON.parse(bodyOf(init)) as { stats: { titleid: string }[] };
    return Response.json({
      statlistscollection: [
        {
          arrangebyfieldid: XUID,
          stats: asked.stats.map(({ titleid }) => ({
            titleid,
            name: "MinutesPlayed",
            value: ms.minutes[titleid] ?? "",
          })),
        },
      ],
    });
  }
  if (url.hostname === "achievements.xboxlive.com") {
    const titleId = url.searchParams.get("titleId") ?? "";
    const language = new Headers(init?.headers).get("accept-language") === "ru-RU" ? "ru" : "en";
    const lists = ms.lists[titleId];
    if (!lists) return Response.json({ achievements: [], pagingInfo: { totalRecords: 0 } });
    const achievements = lists[language];
    return Response.json({
      achievements,
      pagingInfo: { continuationToken: null, totalRecords: achievements.length },
    });
  }
  return new Response("not found", { status: 404 });
}

const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") return Promise.resolve(answerIgdb(url.href, bodyOf(init)));
  if (url.hostname === "images-eds-ssl.xboxlive.com" || url.hostname === "image-ssl.xboxlive.com") {
    return Promise.resolve(
      new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } }),
    );
  }
  return Promise.resolve(answerMicrosoft(url, init));
});

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const calls = (part: string) =>
  fetch.mock.calls.filter(([input]) => addressOf(input).includes(part));

function start(options: { xboxDailyRequests?: number } = {}) {
  server = createTestServer({
    fetch,
    environmentKeys: IGDB_KEYS,
    xboxPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
    ...options,
  });
}

async function runJobs() {
  for (let turn = 0; turn < 200; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

interface XboxState {
  state: string;
  userCode: string | null;
  verificationUri: string | null;
  expiresAt: string | null;
  gamertag: string | null;
  signedInAt: string | null;
  problem: string | null;
}

async function keysState(): Promise<XboxState> {
  const response = await server.request("/api/admin/keys", { cookie });
  return ((await response.json()) as { xbox: XboxState }).xbox;
}

const startSignIn = () =>
  server.request("/api/admin/keys/xbox/sign-in", { method: "POST", cookie });

/** The admin signs in with the code, and the server notices on its next question. */
async function signIn() {
  await startSignIn();
  ms.authorized = true;
  later(5000);
  await runJobs();
}

const connect = (profile: string, as = cookie) =>
  server.request("/api/connections/connect", { body: { provider: "xbox", profile }, cookie: as });

interface Card {
  provider: string;
  available: boolean;
  connection: {
    id: string;
    status: string;
    displayName: string | null;
    gameCount: number;
    progress: { done: number; total: number } | null;
    nextSyncAt: string | null;
  } | null;
}

async function xboxCard(as = cookie): Promise<Card> {
  const response = await server.request("/api/connections", { cookie: as });
  const found = ((await response.json()) as { cards: Card[] }).cards.find(
    ({ provider }) => provider === "xbox",
  );
  if (!found) throw new Error("No Xbox card");
  return found;
}

const items = () => server.db.select().from(importItem).all();

async function gameIdOf(name: string, as = cookie): Promise<string> {
  const list = await server.request("/api/library?sort=name", { cookie: as });
  const found = ((await list.json()) as { items: { gameId: string; name: string }[] }).items.find(
    (item) => item.name === name,
  );
  if (!found) throw new Error(`${name} is not in the collection`);
  return found.gameId;
}

async function entryOf(name: string) {
  const response = await server.request(`/api/library/entry?gameId=${await gameIdOf(name)}`, {
    cookie,
  });
  return (await response.json()) as {
    playtime: { minutes: number; bySource: { provider: string; minutes: number }[] } | null;
    trophies: { provider: string; earned: number; total: number; progress: number }[];
  };
}

interface Set {
  provider: string;
  state: string;
  earned: number;
  total: number;
  groups: {
    achievements: {
      id: string;
      name: string;
      detail: string;
      hidden: boolean;
      earned: boolean;
      earnedAt: string | null;
      rate: number | null;
      points: number | null;
      iconUrl: string | null;
    }[];
  }[];
}

async function setsOf(name: string, language: "en" | "ru" = "en", as = cookie): Promise<Set[]> {
  const gameId = await gameIdOf(name, as);
  const response = await server.request(
    `/api/connections/achievements?gameId=${gameId}&language=${language}`,
    { cookie: as },
  );
  return ((await response.json()) as { sets: Set[] }).sets;
}

beforeEach(async () => {
  clock = new Date("2026-12-10T12:00:00Z");
  ms = {
    authorized: false,
    noProfile: false,
    xstsDown: false,
    refreshError: undefined,
    issued: 0,
    refreshesWith: [],
    profiles: { MossyFern4821: 4210, Empty: 0, Private: 1500 },
    titles: [
      title(
        FORZA,
        "Forza Horizon 6",
        ["PC", "XboxSeries"],
        "9NHDKFH6PF6Q",
        "2026-12-09T20:00:00Z",
        [14, 210, 1000],
      ),
      title(
        HALO,
        "Halo: The Master Chief Collection",
        ["PC", "XboxOne", "XboxSeries"],
        "9MT8PTGVHX2P",
        "2026-11-01T20:00:00Z",
        [0, 0, 7000],
      ),
      title(
        FABLE,
        "Fable II",
        ["Xbox360", "XboxOne", "XboxSeries"],
        null,
        "2026-10-01T20:00:00Z",
        [3, 60, 1000],
      ),
      title(
        WITCHER,
        "The Witcher 3: Wild Hunt",
        ["XboxOne"],
        "BRRC2BP0G9P0",
        "2026-09-01T20:00:00Z",
        [0, 0, 0],
      ),
      title(BEAMNG, "BeamNG.drive", ["Win32"], null, "2026-12-01T20:00:00Z", [0, 0, 0]),
    ],
    minutes: { [FORZA]: "2460", [HALO]: "600", [WITCHER]: "300" },
    lists: {
      [FORZA]: { en: modernList(57, 14, "en"), ru: modernList(57, 14, "ru") },
      [HALO]: { en: modernList(10, 0, "en"), ru: modernList(10, 0, "ru") },
      [FABLE]: { en: list360(50, 3), ru: list360(50, 3) },
    },
    retryAfter: undefined,
    rateLimitOn: "titlehub",
  };
  fetch.mockClear();
  start();
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("the admin's sign-in", () => {
  it("shows a code, then the account once the admin signed in with it", async () => {
    const response = await startSignIn();
    expect(await response.json()).toEqual({
      state: "waiting",
      userCode: "G85LKMWZ",
      verificationUri: "https://www.microsoft.com/link",
      expiresAt: "2026-12-10T12:15:00.000Z",
      gamertag: null,
      signedInAt: null,
      problem: null,
    });
    // A second tab, or a second press, shows the same code.
    expect((await (await startSignIn()).json()) as XboxState).toMatchObject({
      userCode: "G85LKMWZ",
    });
    expect(calls("oauth20_connect.srf")).toHaveLength(1);

    later(5000);
    await runJobs();
    expect((await keysState()).state).toBe("waiting");

    ms.authorized = true;
    later(5000);
    await runJobs();
    expect(await keysState()).toEqual({
      state: "signed_in",
      userCode: null,
      verificationUri: null,
      expiresAt: null,
      gamertag: "QuietComet7731",
      signedInAt: "2026-12-10T12:00:10.000Z",
      problem: null,
    });
  });

  it("stops waiting when the admin cancels", async () => {
    await startSignIn();
    const cancelled = await server.request("/api/admin/keys/xbox/cancel", {
      method: "POST",
      cookie,
    });
    expect(((await cancelled.json()) as XboxState).state).toBe("none");

    ms.authorized = true;
    later(5000);
    await runJobs();
    expect((await keysState()).state).toBe("none");
    expect(calls("oauth20_token.srf")).toHaveLength(0);
  });

  it("says the code ran out after 15 minutes without a sign-in", async () => {
    await startSignIn();
    for (let second = 0; second < 15 * 60; second += 5) {
      later(5000);
      await runJobs();
    }

    expect(await keysState()).toMatchObject({ state: "none", userCode: null, problem: "expired" });
    // About one question every five seconds, none after the end.
    expect(calls("oauth20_token.srf").length).toBeLessThanOrEqual(180);
    later(60_000);
    await runJobs();
    expect(
      server.db
        .select()
        .from(job)
        .all()
        .filter(({ status }) => status === "queued"),
    ).toEqual(expect.not.arrayContaining([expect.objectContaining({ type: "xbox.signIn" })]));
  });

  it("keeps nothing of an account without an Xbox profile", async () => {
    ms.noProfile = true;
    await signIn();

    expect(await keysState()).toMatchObject({
      state: "none",
      gamertag: null,
      problem: "no_profile",
    });
    expect((await xboxCard()).available).toBe(false);
  });

  it("says Microsoft didn't answer when Xbox Live fails after the code was typed", async () => {
    ms.xstsDown = true;
    await signIn();

    expect(await keysState()).toMatchObject({ state: "none", problem: "unreachable" });
  });

  it("says Microsoft didn't answer when no code comes", async () => {
    fetch.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    const response = await startSignIn();

    expect(response.status).toBe(502);
    expect(((await response.json()) as { code: string }).code).toBe("XBOX_UNREACHABLE");
  });
});

describe("connecting Xbox", () => {
  it("is unavailable until the admin signs in, and the rest works", async () => {
    expect(await xboxCard()).toMatchObject({ available: false, connection: null });
    const response = await connect("MossyFern4821");
    expect(((await response.json()) as { code: string }).code).toBe("NO_KEY");
    expect((await server.request("/api/library", { cookie })).status).toBe(200);
  });

  it("refuses text that can't be a gamertag without asking Microsoft", async () => {
    await signIn();
    fetch.mockClear();

    const response = await connect("a@b");

    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe("INVALID_PROFILE");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("looks a numbered gamertag up without its #", async () => {
    await signIn();
    await connect("MossyFern#4821");
    await runJobs();

    expect(calls("/users/gt(MossyFern4821)/")).toHaveLength(1);
    expect((await xboxCard()).connection).toMatchObject({
      status: "ok",
      displayName: "MossyFern4821",
    });
  });

  it("brings Series, One, PC and 360 games with hours, and leaves other launchers' games out", async () => {
    await signIn();
    await connect("MossyFern4821");

    // Counted in games while the import runs.
    await server.jobs.runNext();
    expect((await xboxCard()).connection?.progress).toEqual({ done: 0, total: 4 });
    await runJobs();

    expect((await xboxCard()).connection).toMatchObject({ status: "ok", gameCount: 4 });
    expect(
      items()
        .map(({ externalId, minutes }) => [externalId, minutes])
        .sort(),
    ).toEqual([
      [WITCHER, 300],
      [HALO, 600],
      [FABLE, 0],
      [FORZA, 2460],
    ]);
    // Fable keeps no minutes on Xbox, so there is no history of them.
    const histories = server.db.select().from(playtimeSnapshot).all();
    expect(histories.map(({ externalId }) => externalId).sort()).toEqual([WITCHER, HALO, FORZA]);
    expect(calls("titlehub")[0]?.[0]).toContain("maxItems=5000");
  });

  it("matches by the store ID IGDB knows, then by title, and not by an ID of two games", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();

    expect(
      Object.fromEntries(
        items().map(({ externalId, matchedBy, gameId }) => [
          externalId,
          [matchedBy, gameId !== null],
        ]),
      ),
    ).toEqual({
      [FORZA]: ["xbox_id", true],
      [HALO]: ["xbox_id", true],
      [FABLE]: ["title", true],
      [WITCHER]: ["title", true],
    });
    expect(await gameIdOf("The Witcher 3: Wild Hunt")).toBeDefined();

    // Someone else with the same games: what the server learned needs no question to IGDB.
    const member = await server.createMember(cookie);
    const before = calls("/external_games").length;
    await connect("MossyFern4821", member.cookie);
    await runJobs();
    const linkedAgain = calls("/external_games").slice(before);
    const asked = linkedAgain.map(([, init]) => bodyOf(init)).join(" ");
    expect(asked).not.toContain("9NHDKFH6PF6Q");
    expect(asked).not.toContain("9MT8PTGVHX2P");
  });

  it("says a private history is private, and an empty one is empty", async () => {
    await signIn();
    ms.titles = [];
    await connect("Private");
    await runJobs();
    expect((await xboxCard()).connection?.status).toBe("private");

    await server.request("/api/connections/disconnect", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await connect("Empty");
    await runJobs();
    expect((await xboxCard()).connection).toMatchObject({ status: "ok", gameCount: 0 });
  });

  it("keeps the games of a history that turned private", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    ms.titles = [];
    later(25 * 3600_000);
    await server.request("/api/connections/sync", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await runJobs();

    expect((await xboxCard()).connection).toMatchObject({ status: "private", gameCount: 4 });
  });

  it("says a gamertag nobody has was not found", async () => {
    await signIn();
    await connect("Nobody");
    await runJobs();

    expect((await xboxCard()).connection?.status).toBe("not_found");
  });
});

describe("hours and achievements on the game page", () => {
  it("adds up hours from Steam and Xbox by service", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();

    expect((await entryOf("Forza Horizon 6")).playtime).toMatchObject({
      minutes: 2460,
      bySource: [{ provider: "xbox", minutes: 2460 }],
    });
  });

  it("shows how many achievements a game has only once its list came, counted from the list", async () => {
    await signIn();
    // The lists wait while the games come.
    ms.rateLimitOn = "achievements.xboxlive.com";
    ms.retryAfter = 3600;
    await connect("MossyFern4821");
    await runJobs();
    expect((await entryOf("Forza Horizon 6")).trophies).toEqual([]);

    ms.retryAfter = undefined;
    later(3600_000);
    await runJobs();
    expect((await entryOf("Forza Horizon 6")).trophies).toEqual([
      expect.objectContaining({ provider: "xbox", earned: 14, total: 57, progress: 24 }),
    ]);
    // The Witcher has no achievements on Xbox at all.
    expect((await entryOf("The Witcher 3: Wild Hunt")).trophies).toEqual([]);
  });

  it("asks for a list again only when a new achievement came", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    const first = calls("achievements.xboxlive.com").length;

    later(25 * 3600_000);
    await server.request("/api/connections/sync", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await runJobs();
    expect(calls("achievements.xboxlive.com")).toHaveLength(first);

    ms.titles = ms.titles.map((entry) =>
      entry.titleId === FORZA
        ? {
            ...entry,
            achievement: { ...entry.achievement, currentAchievements: 15, currentGamerscore: 220 },
          }
        : entry,
    );
    ms.lists[FORZA] = { en: modernList(57, 15, "en"), ru: modernList(57, 15, "ru") };
    later(25 * 3600_000);
    await server.request("/api/connections/sync", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await runJobs();

    const asked = calls("achievements.xboxlive.com").slice(first);
    // One request, in English: the shared descriptions of this version are already here.
    expect(asked).toHaveLength(1);
    expect(asked[0]?.[0]).toContain(`titleId=${FORZA}`);
    expect((await entryOf("Forza Horizon 6")).trophies[0]).toMatchObject({ earned: 15, total: 57 });
  });

  it("keeps the progress when Microsoft lists nothing unlocked for a game that has some", async () => {
    await signIn();
    ms.lists[FORZA] = { en: modernList(57, 0, "en"), ru: modernList(57, 0, "ru") };
    await connect("MossyFern4821");
    await runJobs();

    expect((await entryOf("Forza Horizon 6")).trophies).toEqual([]);
    const summary = server.db
      .select()
      .from(achievementSummary)
      .all()
      .find(({ setId }) => setId === FORZA);
    expect(summary).toMatchObject({ earned: 0, total: 0 });
    expect((await setsOf("Forza Horizon 6")).map(({ state }) => state)).toEqual(["failed"]);
  });

  it("shows the list in the interface's language, with points, rarity and dates", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();

    const [set] = await setsOf("Forza Horizon 6", "ru");
    expect(set).toMatchObject({ provider: "xbox", state: "ready", earned: 14, total: 57 });
    const first = set?.groups[0]?.achievements[0];
    expect(first).toMatchObject({
      name: "[ru] Welcome to the Horizon Festival!",
      earned: true,
      earnedAt: "2026-05-19T21:44:20.893Z",
      rate: 62.6,
      points: 10,
    });
    expect(first?.iconUrl).toMatch(/^\/api\/connections\/trophy-icon\/[0-9a-f]{32}$/u);
    // A hidden one comes with its text, for "Show" to reveal without a request.
    const hidden = set?.groups[0]?.achievements.at(-1);
    expect(hidden).toMatchObject({ hidden: true, earned: false, detail: "Hint 57" });
    expect((await setsOf("Forza Horizon 6", "en"))[0]?.groups[0]?.achievements[0]?.name).toBe(
      "Welcome to Horizon",
    );
  });

  it("serves Xbox 360 icons built from the game's and the icon's numbers", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();

    const [set] = await setsOf("Fable II");
    expect(set).toMatchObject({ earned: 3, total: 50 });
    const icon = set?.groups[0]?.achievements[0]?.iconUrl ?? "";
    const response = await server.request(icon, { cookie });
    expect(response.headers.get("content-type")).toBe("image/webp");
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect([width, height]).toEqual([96, 96]);
    expect(calls("image-ssl.xboxlive.com/global/t.4D5307F1/ach/0/26")).toHaveLength(1);
    expect(calls("titleachievements")).toHaveLength(2);
  });

  it("asks for the Russian texts again when they didn't come the first time", async () => {
    const answer = fetch.getMockImplementation();
    const isRussian = (init?: RequestInit) =>
      new Headers(init?.headers).get("accept-language") === "ru-RU";
    fetch.mockImplementation((input, init) =>
      (input instanceof Request ? input.url : input.toString()).includes(
        "achievements.xboxlive.com",
      ) && isRussian(init)
        ? Promise.resolve(new Response("", { status: 404 }))
        : (answer?.(input, init) ?? Promise.reject(new Error("no fake"))),
    );
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    if (answer) fetch.mockImplementation(answer);

    const member = await server.createMember(cookie);
    await connect("MossyFern4821", member.cookie);
    await runJobs();

    const sets = await setsOf("Forza Horizon 6", "ru", member.cookie);
    expect(JSON.stringify(sets)).toContain("[ru] Welcome to the Horizon Festival!");
  });

  it("doesn't ask for the descriptions again for a second person with the same game", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    const russianBefore = calls("achievements.xboxlive.com").filter(
      ([, init]) => new Headers(init?.headers).get("accept-language") === "ru-RU",
    ).length;

    const member = await server.createMember(cookie);
    await connect("MossyFern4821", member.cookie);
    await runJobs();

    const russian = calls("achievements.xboxlive.com").filter(
      ([, init]) => new Headers(init?.headers).get("accept-language") === "ru-RU",
    );
    expect(russian).toHaveLength(russianBefore);
    expect((await setsOf("Forza Horizon 6", "ru", member.cookie))[0]?.state).toBe("ready");
  });
});

describe("Microsoft's limits", () => {
  it("syncs once a day, by the button and at night", async () => {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    const id = (await xboxCard()).connection?.id;
    const profiles = () => calls("/profile/settings").length;
    const before = profiles();

    later(3600_000);
    const tooSoon = await server.request("/api/connections/sync", { body: { id }, cookie });
    expect(tooSoon.status).toBe(429);
    // A day from when the last sync started, after the admin's sign-in a few seconds in.
    expect((await xboxCard()).connection?.nextSyncAt).toBe("2026-12-11T12:00:05.000Z");

    // The night comes before the day is over.
    later(15 * 3600_000);
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect(profiles()).toBe(before);

    later(8 * 3600_000);
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect(profiles()).toBe(before + 1);
  });

  it("puts a sync off for as long as Microsoft asks", async () => {
    await signIn();
    ms.retryAfter = 120;
    await connect("MossyFern4821");
    await runJobs();

    const sync = server.db
      .select()
      .from(job)
      .all()
      .find(({ type }) => type === "library.sync");
    expect(sync).toMatchObject({ status: "queued", runAt: new Date("2026-12-10T12:02:05.000Z") });
    expect((await xboxCard()).connection?.status).toBe("unavailable");

    ms.retryAfter = undefined;
    later(120_000);
    await runJobs();
    expect((await xboxCard()).connection?.status).toBe("ok");
  });

  it("leaves lists past the day's requests for the next night, and the hours come anyway", async () => {
    server.close();
    start({ xboxDailyRequests: 12 });
    ({ cookie } = await server.createFirstAdmin());
    await signIn();
    await connect("MossyFern4821");
    await runJobs();

    expect((await xboxCard()).connection?.status).toBe("ok");
    expect((await entryOf("Forza Horizon 6")).playtime?.minutes).toBe(2460);
    expect((await setsOf("Forza Horizon 6"))[0]?.state).toBe("ready");
    expect((await setsOf("Fable II"))[0]?.state).toBe("waiting");
  });
});

describe("Microsoft refusing the sign-in", () => {
  async function refusedWith(error: string) {
    await signIn();
    await connect("MossyFern4821");
    await runJobs();
    // A day later the access token has run out and the sign-in needs renewing.
    ms.refreshError = error;
    later(25 * 3600_000);
    await server.request("/api/connections/sync", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await runJobs();
  }

  it("stops every Xbox connection and tells the admin", async () => {
    await refusedWith("invalid_grant");

    expect((await xboxCard()).connection?.status).toBe("key_expired");
    expect((await keysState()).state).toBe("revoked");
    const notices = await server.request("/api/admin/notices", { cookie });
    expect(await notices.json()).toEqual({ psnToken: null, xboxSignIn: "revoked" });
    // Games and hours stay.
    expect((await xboxCard()).connection?.gameCount).toBe(4);
  });

  it("tells a turned-off client apart", async () => {
    await refusedWith("invalid_client");

    expect((await keysState()).state).toBe("client_disabled");
    const notices = await server.request("/api/admin/notices", { cookie });
    expect(await notices.json()).toEqual({ psnToken: null, xboxSignIn: "client_disabled" });
  });

  it("syncs again once the admin signs in anew", async () => {
    await refusedWith("invalid_grant");
    ms.refreshError = undefined;
    ms.authorized = false;
    const profiles = calls("/profile/settings").length;

    await signIn();

    expect((await keysState()).state).toBe("signed_in");
    expect((await xboxCard()).connection?.status).toBe("ok");
    expect(calls("/profile/settings").length).toBe(profiles + 1);
  });

  it("keeps the sign-in's tokens out of the log, the answers and the job errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await startSignIn();
    const keys = JSON.stringify(await keysState());
    ms.authorized = true;
    later(5000);
    await runJobs();
    ms.refreshError = "invalid_grant";
    await connect("MossyFern4821");
    await runJobs();
    later(25 * 3600_000);
    await server.request("/api/connections/sync", {
      body: { id: (await xboxCard()).connection?.id },
      cookie,
    });
    await runJobs();

    const texts = [
      keys,
      JSON.stringify(await keysState()),
      ...log.mock.calls.map((args) => args.join(" ")),
      ...server.db
        .select()
        .from(job)
        .all()
        .map(({ lastError }) => lastError ?? ""),
      ...server.db
        .select()
        .from(connection)
        .all()
        .map(({ statusDetail }) => statusDetail ?? ""),
    ].join("\n");
    for (const secret of [DEVICE_CODE, "refresh-token-", "access-", "xsts-token", "user-token"]) {
      expect(texts).not.toContain(secret);
    }
    log.mockRestore();
  });
});
