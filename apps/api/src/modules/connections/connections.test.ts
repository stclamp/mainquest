import { randomUUIDv7 } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  achievementSummary,
  connection,
  game,
  gameExternalId,
  importItem,
  job,
  libraryEntry,
  playtimeChange,
  playtimeSnapshot,
} from "@mainquest/db";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const STEAM_KEY = "steam-key-0123456789";
const IGDB_KEYS = { igdbClientId: "client", igdbClientSecret: "secret" };
const STEAM_ID = "76561197960435530";
const OTHER_STEAM_ID = "76561197960287930";

interface OwnedGame {
  appid: number;
  name: string;
  playtime_forever: number;
  rtime_last_played?: number;
}

interface IgdbRaw {
  id: number;
  name: string;
  url: string;
  version_parent?: number;
  cover?: { image_id: string };
}

const igdbGame = (id: number, name: string, extra: Partial<IgdbRaw> = {}): IgdbRaw => ({
  id,
  name,
  url: `https://www.igdb.com/games/${String(id)}`,
  ...extra,
});

// Shaped like IGDB's real answers of 2026-11-10, cut down to the fields the server reads.
const CATALOG: IgdbRaw[] = [
  igdbGame(72, "Portal 2", { cover: { image_id: "co72" } }),
  igdbGame(1942, "The Witcher 3: Wild Hunt"),
  igdbGame(22439, "The Witcher 3: Wild Hunt - Game of the Year Edition", { version_parent: 1942 }),
  igdbGame(113112, "Hades", { cover: { image_id: "co113112" } }),
  igdbGame(17000, "Celeste"),
  igdbGame(7351, "Doom"),
  igdbGame(673, "Doom"),
  igdbGame(231, "Half-Life"),
];
const STEAM_LINKS: Record<string, number> = {
  "620": 72,
  "292030": 1942,
  "499450": 22439,
  "1145360": 113112,
};

const DAY = 24 * 60 * 60;
const AVATAR = `https://avatars.steamstatic.com/${"ab12".repeat(10)}_full.jpg`;
const AVATAR_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const COVER_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
let clock: Date;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

interface Steam {
  vanity: Record<string, string>;
  players: Record<string, string>;
  avatar: string;
  /** `undefined` answers the way Steam does for a profile that hides its games. */
  owned: Record<string, OwnedGame[] | undefined>;
  failure: number | undefined;
  throws: string | undefined;
  /** Holds the answer of one Steam method until released, as a slow Steam would. */
  hold: { method: string; until: Promise<void> } | undefined;
  /** By app: no entry is a game without achievements. */
  achievements: Record<string, { total: number; earned: number }>;
  achievementsFailure: number | undefined;
  /** Answers as Steam does for a hidden profile. */
  achievementsEmpty: boolean;
}

let steam: Steam;
let igdbDown: boolean;
let server: TestServer;
let cookie: string;
let userId: string;

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === "string" ? init.body : "";
}

function answerIgdb(url: string, query: string): Response {
  if (igdbDown) return new Response("down", { status: 503 });
  if (url.endsWith("/external_games")) {
    const uids = [...query.matchAll(/"(\d+)"/gu)].map(([, uid]) => uid ?? "");
    return Response.json(
      uids.flatMap((uid) => {
        const linked = STEAM_LINKS[uid];
        return linked === undefined ? [] : [{ id: Number(uid) + 1, game: linked, uid }];
      }),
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
    return Response.json(
      CATALOG.filter(
        ({ name, version_parent: parent }) =>
          parent === undefined && name.toLowerCase().includes(term.split(":")[0] ?? term),
      ),
    );
  }
  return Response.json([]);
}

const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (steam.hold && url.href.includes(steam.hold.method)) await steam.hold.until;
  return answer(input, init);
});

function answer(input: string | URL | Request, init: RequestInit | undefined): Promise<Response> {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") return Promise.resolve(answerIgdb(url.href, bodyOf(init)));
  if (url.hostname === "images.igdb.com") {
    return Promise.resolve(
      new Response(COVER_BYTES, { headers: { "content-type": "image/jpeg" } }),
    );
  }
  if (url.hostname.endsWith("steamstatic.com")) {
    return Promise.resolve(
      new Response(AVATAR_BYTES, { headers: { "content-type": "image/jpeg" } }),
    );
  }

  if (steam.throws !== undefined) return Promise.reject(new Error(steam.throws));
  if (steam.failure !== undefined) {
    return Promise.resolve(new Response("busy", { status: steam.failure }));
  }
  const steamId = url.searchParams.get("steamid") ?? url.searchParams.get("steamids") ?? "";
  if (url.pathname.includes("ResolveVanityURL")) {
    const found = steam.vanity[url.searchParams.get("vanityurl") ?? ""];
    return Promise.resolve(
      Response.json({
        response: found ? { success: 1, steamid: found } : { success: 42, message: "No match" },
      }),
    );
  }
  if (url.pathname.includes("GetPlayerSummaries")) {
    const name = steam.players[steamId];
    return Promise.resolve(
      Response.json({
        response: {
          players: name ? [{ steamid: steamId, personaname: name, avatarfull: steam.avatar }] : [],
        },
      }),
    );
  }
  if (url.pathname.includes("GetOwnedGames")) {
    const games = steam.owned[steamId];
    // What Steam answered on 2026-11-10 for profiles whose game details are hidden: HTTP 200
    // with an empty response. The key owner always sees their own games, hidden or not.
    if (games === undefined) return Promise.resolve(Response.json({ response: {} }));
    return Promise.resolve(Response.json({ response: { game_count: games.length, games } }));
  }
  if (url.pathname.includes("GetTopAchievementsForGames")) {
    if (steam.achievementsFailure !== undefined) {
      return Promise.resolve(new Response("busy", { status: steam.achievementsFailure }));
    }
    if (steam.achievementsEmpty) return Promise.resolve(Response.json({ response: {} }));
    const appIds = [...url.searchParams]
      .filter(([name]) => name.startsWith("appids["))
      .map(([, appId]) => appId);
    // Shaped like Steam's answer of 2026-11-11: a game without achievements has no total, and
    // the list holds only what the person earned.
    return Promise.resolve(
      Response.json({
        response: {
          games: appIds.map((appId) => {
            const known = steam.achievements[appId];
            if (!known) return { appid: Number(appId) };
            return {
              appid: Number(appId),
              total_achievements: known.total,
              achievements: Array.from({ length: known.earned }, (_, index) => ({
                statid: 1,
                bit: index,
                name: `Achievement ${String(index)}`,
              })),
            };
          }),
        },
      }),
    );
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

function owned(appid: number, name: string, minutes: number, lastPlayed?: Date): OwnedGame {
  return {
    appid,
    name,
    playtime_forever: minutes,
    ...(lastPlayed ? { rtime_last_played: seconds(lastPlayed) } : {}),
  };
}

function start(environmentKeys: Record<string, string> = { steamApiKey: STEAM_KEY, ...IGDB_KEYS }) {
  server = createTestServer({
    fetch,
    environmentKeys,
    steamPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
  });
}

async function signIn() {
  ({ cookie } = await server.createFirstAdmin());
  const state = await server.request("/api/auth/state", { cookie });
  userId = ((await state.json()) as { user: { id: string } }).user.id;
}

async function runJobs() {
  for (let turn = 0; turn < 50; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

async function connect(profile: string, as = cookie, timeZone?: string) {
  return server.request("/api/connections/connect", {
    body: { provider: "steam", profile, ...(timeZone ? { timeZone } : {}) },
    cookie: as,
  });
}

interface Card {
  available: boolean;
  connection: {
    id: string;
    status: string;
    displayName: string | null;
    avatarUrl: string | null;
    progress: { done: number; total: number } | null;
    gameCount: number;
    unmatchedCount: number;
    firstSnapshotDate: string | null;
    syncedAt: string | null;
  } | null;
}

async function card(as = cookie): Promise<Card> {
  const response = await server.request("/api/connections", { cookie: as });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { cards: Card[] };
  const [steamCard] = body.cards;
  if (!steamCard) throw new Error("No Steam card");
  return steamCard;
}

async function connectionId(): Promise<string> {
  const { connection: live } = await card();
  if (!live) throw new Error("Not connected");
  return live.id;
}

const sync = async (id: string, as = cookie) =>
  server.request("/api/connections/sync", { body: { id }, cookie: as });

const disconnect = async (id: string, as = cookie) =>
  server.request("/api/connections/disconnect", { body: { id }, cookie: as });

interface LibraryItem {
  gameId: string;
  name: string;
  status: string;
  rating: number | null;
  minutes: number | null;
}

async function libraryItems(): Promise<LibraryItem[]> {
  const response = await server.request("/api/library?sort=name", { cookie });
  return ((await response.json()) as { items: LibraryItem[] }).items;
}

const gameIdOf = (igdbId: number) =>
  server.db
    .select({ gameId: gameExternalId.gameId })
    .from(gameExternalId)
    .where(and(eq(gameExternalId.provider, "igdb"), eq(gameExternalId.externalId, String(igdbId))))
    .get()?.gameId;

const items = () => server.db.select().from(importItem).all();
const snapshots = () => server.db.select().from(playtimeSnapshot).all();

beforeEach(async () => {
  clock = new Date("2026-11-10T12:00:00Z");
  igdbDown = false;
  steam = {
    vanity: { robinwalker: STEAM_ID },
    players: { [STEAM_ID]: "Robin", [OTHER_STEAM_ID]: "Other" },
    avatar: AVATAR,
    owned: {
      [STEAM_ID]: [owned(620, "Portal 2", 1860, new Date("2026-11-09T20:00:00Z"))],
      [OTHER_STEAM_ID]: [],
    },
    failure: undefined,
    throws: undefined,
    hold: undefined,
    achievements: {},
    achievementsFailure: undefined,
    achievementsEmpty: false,
  };
  fetch.mockClear();
  start();
  await signIn();
});

afterEach(() => {
  server.close();
});

describe("connecting", () => {
  it.each([
    `https://steamcommunity.com/profiles/${STEAM_ID}`,
    "https://steamcommunity.com/id/robinwalker",
    STEAM_ID,
    "robinwalker",
  ])("connects the same account from %s", async (profile) => {
    expect((await connect(profile)).status).toBe(200);
    await runJobs();

    const rows = server.db.select().from(connection).all();
    expect(rows).toEqual([expect.objectContaining({ externalId: STEAM_ID, status: "ok" })]);
    expect((await card()).connection).toMatchObject({ displayName: "Robin", gameCount: 1 });
  });

  it("refuses text that can't be a profile without asking Steam", async () => {
    const response = await connect("abc def");

    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe("INVALID_PROFILE");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers at once and leaves the import to the queue", async () => {
    const response = await connect(STEAM_ID);

    expect(await response.json()).toMatchObject({ status: "pending" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a second connection while one is in use", async () => {
    await connect(STEAM_ID);
    expect((await connect(OTHER_STEAM_ID)).status).toBe(409);
  });

  it("says a profile name nobody has was not found", async () => {
    await connect("nobody-has-this");
    await runJobs();

    expect((await card()).connection).toMatchObject({ status: "not_found" });
    const [failed] = server.db.select().from(job).where(eq(job.type, "library.sync")).all();
    expect(failed).toMatchObject({ status: "failed", attempts: 1 });
  });
});

describe("a private profile", () => {
  it("says so, and imports once it is opened and checked again", async () => {
    steam.owned[STEAM_ID] = undefined;
    await connect(STEAM_ID);
    await runJobs();
    expect((await card()).connection).toMatchObject({ status: "private" });
    expect(await libraryItems()).toEqual([]);

    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 60)];
    expect((await sync(await connectionId())).status).toBe(200);
    await runJobs();

    expect((await card()).connection).toMatchObject({ status: "ok", gameCount: 1 });
    expect(await libraryItems()).toEqual([expect.objectContaining({ name: "Portal 2" })]);
  });
});

describe("the import", () => {
  beforeEach(() => {
    steam.owned[STEAM_ID] = [
      owned(620, "Portal 2", 1860),
      owned(499450, "The Witcher 3: Wild Hunt GOTY", 0),
      owned(504230, "Celeste™", 40),
      owned(2280, "Doom", 5),
      owned(280, "Half-Life: Source", 10),
    ];
  });

  it("counts games while it runs and files the matched ones as unsorted", async () => {
    await connect(STEAM_ID);
    await server.jobs.runNext();
    expect((await card()).connection).toMatchObject({
      status: "syncing",
      progress: { done: 0, total: 5 },
    });

    await runJobs();
    expect((await card()).connection).toMatchObject({
      status: "ok",
      progress: null,
      gameCount: 3,
      unmatchedCount: 2,
    });
    expect(await libraryItems()).toEqual([
      expect.objectContaining({ name: "Celeste", status: "unsorted", minutes: 40 }),
      expect.objectContaining({ name: "Portal 2", status: "unsorted", minutes: 1860 }),
      expect.objectContaining({ name: "The Witcher 3: Wild Hunt", minutes: null }),
    ]);
    // The new games make one line of the diary, not one line each.
    const diary = await server.request("/api/diary?language=en", { cookie });
    const { days } = (await diary.json()) as { days: { items: { kind: string }[] }[] };
    expect(days.flatMap((day) => day.items)).toEqual([
      { kind: "imported", provider: "steam", count: 3 },
    ]);
  });

  it("counts two Steam editions of one game as one game", async () => {
    steam.owned[STEAM_ID] = [
      owned(292030, "The Witcher 3: Wild Hunt", 600),
      owned(499450, "The Witcher 3: Wild Hunt GOTY", 30),
    ];
    await connect(STEAM_ID);
    await runJobs();

    expect(items().filter((item) => item.state === "matched")).toHaveLength(2);
    expect(await libraryItems()).toHaveLength(1);
    expect((await card()).connection).toMatchObject({ gameCount: 1, unmatchedCount: 0 });
  });

  it("matches by known link, by IGDB's Steam link and by exact title", async () => {
    // Known before: another person's import already linked it.
    const known = randomUUIDv7();
    server.db
      .insert(game)
      .values({
        id: known,
        name: "Portal 2",
        genres: [],
        platforms: [],
        igdbUrl: "u",
        fetchedAt: clock,
      })
      .run();
    server.db
      .insert(gameExternalId)
      .values({ gameId: known, provider: "steam", externalId: "620" })
      .run();

    await connect(STEAM_ID);
    await runJobs();

    const byApp = new Map(items().map((item) => [item.externalId, item]));
    expect(byApp.get("620")).toMatchObject({
      state: "matched",
      gameId: known,
      matchedBy: "steam_id",
    });
    expect(byApp.get("499450")).toMatchObject({ state: "matched", matchedBy: "steam_id" });
    expect(byApp.get("504230")).toMatchObject({ state: "matched", matchedBy: "title" });
    // Two games share the title, and a similar title isn't the same game.
    expect(byApp.get("2280")).toMatchObject({ state: "unmatched", gameId: null });
    expect(byApp.get("280")).toMatchObject({ state: "unmatched", gameId: null });
  });

  it("files an edition under the game it belongs to", async () => {
    await connect(STEAM_ID);
    await runJobs();

    const edition = items().find(({ externalId }) => externalId === "499450");
    expect(edition?.gameId).toBe(gameIdOf(1942));
    const link = server.db
      .select()
      .from(gameExternalId)
      .where(and(eq(gameExternalId.provider, "steam"), eq(gameExternalId.externalId, "499450")))
      .get();
    expect(link?.gameId).toBe(gameIdOf(1942));
  });

  it("links a title match only for this import, not for the whole server", async () => {
    await connect(STEAM_ID);
    await runJobs();

    const links = server.db
      .select()
      .from(gameExternalId)
      .where(and(eq(gameExternalId.provider, "steam"), eq(gameExternalId.externalId, "504230")))
      .all();
    expect(links).toEqual([]);
  });

  it("keeps the status and rating of a game already in the collection", async () => {
    await connect(STEAM_ID);
    // The catalog knows Portal 2 from a search before the import.
    await server.jobs.runNext();
    const portal = randomUUIDv7();
    server.db
      .insert(game)
      .values({
        id: portal,
        name: "Portal 2",
        genres: [],
        platforms: [],
        igdbUrl: "u",
        fetchedAt: clock,
      })
      .run();
    server.db
      .insert(gameExternalId)
      .values({ gameId: portal, provider: "steam", externalId: "620" })
      .run();
    const updatedAt = new Date("2026-01-01T00:00:00Z");
    server.db
      .insert(libraryEntry)
      .values({
        id: randomUUIDv7(),
        userId,
        gameId: portal,
        status: "completed",
        rating: 9,
        addedAt: updatedAt,
        updatedAt,
      })
      .run();
    await runJobs();

    const entry = server.db
      .select()
      .from(libraryEntry)
      .where(eq(libraryEntry.gameId, portal))
      .get();
    expect(entry).toMatchObject({ status: "completed", rating: 9, updatedAt });
    expect((await libraryItems()).find(({ name }) => name === "Portal 2")?.minutes).toBe(1860);
    // A game already in the collection is not new from the import.
    const diary = await server.request("/api/diary?language=en", { cookie });
    const { days } = (await diary.json()) as {
      days: { items: { kind: string; count?: number }[] }[];
    };
    expect(days.flatMap((day) => day.items).find((item) => item.kind === "imported")?.count).toBe(
      2,
    );
  });

  it("leaves games unmatched for the next sync when IGDB is down", async () => {
    igdbDown = true;
    await connect(STEAM_ID);
    await runJobs();

    const match = server.db.select().from(job).where(eq(job.type, "library.match")).get();
    expect(match).toMatchObject({ status: "queued", attempts: 1 });
    expect(items().every(({ state }) => state === "pending")).toBe(true);

    igdbDown = false;
    clock = new Date(clock.getTime() + 60_000);
    await runJobs();
    expect((await card()).connection).toMatchObject({ status: "ok", gameCount: 3 });
  });
});

describe("hours", () => {
  it("shows the hours and the day their history starts on the game's page", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const [portal] = await libraryItems();

    const response = await server.request(`/api/library/entry?gameId=${portal?.gameId ?? ""}`, {
      cookie,
    });
    expect(await response.json()).toMatchObject({
      playtime: { minutes: 1860, since: "2026-11-10" },
    });
    expect((await card()).connection?.firstSnapshotDate).toBe("2026-11-10");
  });

  it("shows no hours for a game added by hand", async () => {
    const id = randomUUIDv7();
    server.db
      .insert(game)
      .values({ id, name: "Hades", genres: [], platforms: [], igdbUrl: "u", fetchedAt: clock })
      .run();
    await server.request("/api/library/set", { body: { gameId: id, status: "playing" }, cookie });

    const response = await server.request(`/api/library/entry?gameId=${id}`, { cookie });
    expect(await response.json()).toMatchObject({ playtime: null });
    expect((await libraryItems())[0]?.minutes).toBeNull();
  });
});

describe("Steam achievements", () => {
  async function trophiesOf(name: string) {
    const found = (await libraryItems()).find((item) => item.name === name);
    const response = await server.request(`/api/library/entry?gameId=${found?.gameId ?? ""}`, {
      cookie,
    });
    return ((await response.json()) as { trophies: unknown[] }).trophies;
  }

  const achievementCalls = () =>
    fetch.mock.calls
      .map(([input]) =>
        input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url),
      )
      .filter((url) => url.pathname.includes("GetTopAchievementsForGames"));

  it("shows how many achievements were earned on the game's page", async () => {
    steam.achievements = { "620": { total: 51, earned: 35 } };
    await connect(STEAM_ID);
    await runJobs();

    expect(await trophiesOf("Portal 2")).toEqual([
      {
        provider: "steam",
        setId: "620",
        name: "Portal 2",
        platform: "",
        earned: 35,
        total: 51,
        progress: 68,
        platinum: false,
      },
    ]);
  });

  it("gives a game without achievements no line, and takes it from one that lost them", async () => {
    await connect(STEAM_ID);
    await runJobs();
    expect(await trophiesOf("Portal 2")).toEqual([]);

    steam.achievements = { "620": { total: 51, earned: 51 } };
    await sync(await connectionId());
    await runJobs();
    expect(await trophiesOf("Portal 2")).toMatchObject([{ earned: 51, progress: 100 }]);

    steam.achievements = {};
    await sync(await connectionId());
    await runJobs();
    expect(await trophiesOf("Portal 2")).toEqual([]);
  });

  it("asks about a whole library a few hundred games at a time", async () => {
    steam.owned[STEAM_ID] = Array.from({ length: 450 }, (_, index) =>
      owned(100_000 + index, `Game ${String(index)}`, 0),
    );
    fetch.mockClear();
    await connect(STEAM_ID);
    // The sync alone: matching 450 games is beside the point here.
    await server.jobs.runNext();

    const sizes = achievementCalls().map(
      (url) => [...url.searchParams.keys()].filter((name) => name.startsWith("appids[")).length,
    );
    expect(sizes).toEqual([200, 200, 50]);
  });

  it("keeps the hours and the summaries it had when Steam won't say", async () => {
    steam.achievements = { "620": { total: 51, earned: 35 } };
    await connect(STEAM_ID);
    await runJobs();

    steam.achievements = { "620": { total: 51, earned: 40 } };
    steam.achievementsFailure = 500;
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900)];
    clock = new Date(clock.getTime() + DAY * 1000);
    await sync(await connectionId());
    await runJobs();

    expect((await card()).connection?.status).toBe("ok");
    expect((await libraryItems())[0]?.minutes).toBe(1900);
    expect(await trophiesOf("Portal 2")).toMatchObject([{ earned: 35 }]);
  });

  it("keeps the summaries when Steam's answer is empty", async () => {
    steam.achievements = { "620": { total: 51, earned: 35 } };
    await connect(STEAM_ID);
    await runJobs();

    steam.achievementsEmpty = true;
    await sync(await connectionId());
    await runJobs();

    expect((await card()).connection?.status).toBe("ok");
    expect(await trophiesOf("Portal 2")).toMatchObject([{ earned: 35 }]);
  });

  it("writes no summaries after disconnecting in the middle of a sync", async () => {
    steam.achievements = { "620": { total: 51, earned: 35 } };
    let release!: () => void;
    steam.hold = {
      method: "GetTopAchievementsForGames",
      until: new Promise((resolve) => {
        release = resolve;
      }),
    };
    await connect(STEAM_ID);
    const running = server.jobs.runNext();
    await vi.waitFor(() => {
      expect(achievementCalls()).toHaveLength(1);
    });
    await disconnect(await connectionId());
    release();
    await running;
    await runJobs();

    expect(server.db.select().from(achievementSummary).all()).toEqual([]);
  });

  it("keeps the key out of the error it logs", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    steam.achievementsFailure = 500;
    await connect(STEAM_ID);
    await runJobs();

    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain(STEAM_KEY);
    expect(JSON.stringify(server.db.select().from(job).all())).not.toContain(STEAM_KEY);
    logged.mockRestore();
  });
});

describe("snapshots", () => {
  it("keeps one per game and day, and starts another the next day", async () => {
    await connect(STEAM_ID);
    await runJobs();
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900)];
    await sync(await connectionId());
    await runJobs();
    expect(snapshots()).toEqual([expect.objectContaining({ date: "2026-11-10", minutes: 1900 })]);

    clock = new Date("2026-11-11T12:00:00Z");
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 2000)];
    await sync(await connectionId());
    await runJobs();
    expect(snapshots().map(({ date, minutes }) => [date, minutes])).toEqual([
      ["2026-11-10", 1900],
      ["2026-11-11", 2000],
    ]);
  });

  it("keep when they were taken and when the game was last started", async () => {
    const lastPlayed = new Date("2026-11-09T21:40:00Z");
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900, lastPlayed)];
    await connect(STEAM_ID);
    await runJobs();

    expect(snapshots()).toEqual([
      expect.objectContaining({ takenAt: clock, lastPlayedAt: lastPlayed }),
    ]);
  });

  it("dates them by the person's day, not the server's", async () => {
    // Half past noon in Kyiv, still morning on the server's clock.
    clock = new Date("2026-11-11T10:30:00Z");
    await connect(STEAM_ID, cookie, "Europe/Kyiv");
    await runJobs();

    expect(snapshots()[0]?.date).toBe("2026-11-11");
  });

  it("files a morning sync under the evening before", async () => {
    clock = new Date("2026-11-11T04:00:05Z");
    await connect(STEAM_ID);
    await runJobs();

    expect(snapshots()[0]?.date).toBe("2026-11-10");
  });

  it.each([
    ["in the morning", "2026-11-11T09:00:00Z", "2026-11-10"],
    ["in the afternoon", "2026-11-11T13:00:00Z", "2026-11-11"],
  ])("keeps the night's snapshot when a sync by hand follows %s", async (_, then, day) => {
    clock = new Date("2026-11-11T04:00:05Z");
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900)];
    await connect(STEAM_ID);
    await runJobs();
    clock = new Date(then);
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1960)];
    await sync(await connectionId());
    await runJobs();

    expect(snapshots().map(({ date, minutes }) => [date, minutes])).toEqual([
      ["2026-11-10", 1900],
      [day, 1960],
    ]);
  });
});

describe("a game started between syncs", () => {
  const firstSync = new Date("2026-11-15T02:00:05Z");

  async function syncAgain(games: ReturnType<typeof owned>[]) {
    clock = new Date("2026-11-16T02:00:05Z");
    steam.owned[STEAM_ID] = games;
    await sync(await connectionId());
    await runJobs();
  }

  beforeEach(async () => {
    clock = firstSync;
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900)];
    await connect(STEAM_ID);
    await runJobs();
  });

  const of = (externalId: string) =>
    snapshots()
      .filter((row) => row.externalId === externalId)
      .map(({ date, minutes, takenAt }) => [date, minutes, takenAt]);

  it("had zero hours at the sync before, so its first evening is not lost", async () => {
    await syncAgain([
      owned(620, "Portal 2", 1900),
      owned(427520, "Factorio", 81, new Date("2026-11-15T19:30:00Z")),
    ]);

    expect(of("427520")).toEqual([
      ["2026-11-14", 0, firstSync],
      ["2026-11-15", 81, clock],
    ]);
  });

  it("is left alone when its last start comes before the sync before", async () => {
    await syncAgain([
      owned(620, "Portal 2", 1900),
      owned(400, "Portal", 300, new Date("2026-11-01T19:30:00Z")),
      owned(500, "Left 4 Dead", 120),
    ]);

    expect(of("400")).toEqual([["2026-11-15", 300, clock]]);
    expect(of("500")).toEqual([["2026-11-15", 120, clock]]);
  });

  it("is left alone when an earlier sync has it", async () => {
    await syncAgain([owned(620, "Portal 2", 1960, new Date("2026-11-15T19:30:00Z"))]);

    expect(of("620")).toEqual([
      ["2026-11-14", 1900, firstSync],
      ["2026-11-15", 1960, clock],
    ]);
  });

  const changes = () =>
    server.db
      .select()
      .from(playtimeChange)
      .all()
      .map(({ externalId, minutes, takenAt, startedAt }) => ({
        externalId,
        minutes,
        takenAt,
        startedAt,
      }));

  it("keeps the play between snapshots for hours by day, once however often it syncs", async () => {
    const start = new Date("2026-11-15T19:30:00Z");
    await syncAgain([owned(620, "Portal 2", 1960, start), owned(427520, "Factorio", 81, start)]);
    const expected = [
      { externalId: "620", minutes: 60, takenAt: clock, startedAt: start },
      { externalId: "427520", minutes: 81, takenAt: clock, startedAt: start },
    ];
    expect(changes()).toEqual(expect.arrayContaining(expected));
    expect(changes()).toHaveLength(2);

    // The same sync again, then one with nothing played.
    await sync(await connectionId());
    await runJobs();
    clock = new Date("2026-11-17T02:00:05Z");
    await sync(await connectionId());
    await runJobs();
    expect(changes()).toEqual(expect.arrayContaining(expected));
    expect(changes()).toHaveLength(2);
  });
});

describe("covers", () => {
  const coverDownloads = () =>
    fetch.mock.calls
      .map(([input]) => String(input instanceof Request ? input.url : input))
      .filter((url) => url.startsWith("https://images.igdb.com/"));
  const isStored = (imageId: string) =>
    existsSync(path.join(server.dir, "images", "covers", `${imageId}.jpg`));

  it("are downloaded once the games are matched, before anyone opens the list", async () => {
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1860), owned(1145360, "Hades", 0)];
    await connect(STEAM_ID);
    await runJobs();

    expect(isStored("co72")).toBe(true);
    expect(isStored("co113112")).toBe(true);
    expect(coverDownloads()).toHaveLength(2);
  });

  it("are not downloaded again by the next sync", async () => {
    await connect(STEAM_ID);
    await runJobs();
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1860), owned(1145360, "Hades", 0)];
    await sync(await connectionId());
    await runJobs();

    expect(coverDownloads()).toEqual([
      "https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co72.jpg",
      "https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co113112.jpg",
    ]);
  });

  it("are queued once per person, however many portions there are", async () => {
    // Known from before, so that three portions cost no searches.
    steam.owned[STEAM_ID] = [];
    for (let index = 0; index < 250; index += 1) {
      const id = randomUUIDv7();
      const appId = 900_000 + index;
      steam.owned[STEAM_ID].push(owned(appId, `Game ${String(index)}`, 0));
      server.db
        .insert(game)
        .values({
          id,
          name: `Game ${String(index)}`,
          genres: [],
          platforms: [],
          igdbUrl: "u",
          fetchedAt: clock,
        })
        .run();
      server.db
        .insert(gameExternalId)
        .values({ gameId: id, provider: "steam", externalId: String(appId) })
        .run();
    }
    await connect(STEAM_ID);
    await runJobs();

    const queued = server.db.select().from(job).where(eq(job.type, "library.covers")).all();
    expect(queued).toHaveLength(1);
  });
});

describe("sync now", () => {
  it("queues one sync however often it is pressed, and brings new games", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const id = await connectionId();

    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1860), owned(1145360, "Hades", 0)];
    await sync(id);
    await sync(id);
    const queued = server.db
      .select()
      .from(job)
      .where(and(eq(job.type, "library.sync"), eq(job.status, "queued")))
      .all();
    expect(queued).toHaveLength(1);

    await runJobs();
    expect((await libraryItems()).map(({ name }) => name)).toEqual(["Hades", "Portal 2"]);
  });

  it("refuses someone else's connection", async () => {
    await connect(STEAM_ID);
    const id = await connectionId();
    const member = await server.createMember(cookie);

    expect((await sync(id, member.cookie)).status).toBe(404);
    expect((await disconnect(id, member.cookie)).status).toBe(404);
    expect((await card(member.cookie)).connection).toBeNull();
  });
});

describe("Steam being down", () => {
  it("says it will try again, and the rest of the app keeps working", async () => {
    steam.failure = 500;
    await connect(STEAM_ID);
    await runJobs();

    expect((await card()).connection).toMatchObject({ status: "unavailable" });
    const retry = server.db.select().from(job).where(eq(job.type, "library.sync")).get();
    expect(retry).toMatchObject({ status: "queued", attempts: 1 });
    expect((await server.request("/api/library/counts", { cookie })).status).toBe(200);
  });

  it("keeps the key out of the error the admin sees", async () => {
    steam.throws = `fetch failed: https://api.steampowered.com/?key=${STEAM_KEY}&steamid=1`;
    await connect(STEAM_ID);
    await runJobs();

    const rows = server.db.select().from(job).all();
    expect(rows.some(({ lastError }) => lastError?.includes(STEAM_KEY))).toBe(false);
    const response = await server.request("/api/connections", { cookie });
    expect(await response.text()).not.toContain(STEAM_KEY);
  });
});

describe("without a Steam key", () => {
  it("says Steam is unavailable and refuses to connect", async () => {
    server.close();
    start(IGDB_KEYS);
    await signIn();

    expect(await card()).toMatchObject({ available: false, connection: null });
    expect((await connect(STEAM_ID)).status).toBe(409);
  });
});

describe("disconnecting", () => {
  it("keeps games and hours, stops the nightly sync, and resumes history on reconnecting", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const id = await connectionId();

    expect((await disconnect(id)).status).toBe(200);
    expect((await card()).connection).toBeNull();
    expect((await libraryItems())[0]).toMatchObject({ name: "Portal 2", minutes: 1860 });

    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    const syncs = server.db.select().from(job).where(eq(job.type, "library.sync")).all();
    expect(syncs).toHaveLength(1);

    clock = new Date("2026-11-12T12:00:00Z");
    await connect("robinwalker");
    await runJobs();
    expect(server.db.select().from(connection).all()).toEqual([
      expect.objectContaining({ id, status: "ok" }),
    ]);
    expect(snapshots().map(({ date }) => date)).toEqual(["2026-11-10", "2026-11-12"]);
  });

  it("starts a new history for another account", async () => {
    await connect(STEAM_ID);
    await runJobs();
    await disconnect(await connectionId());
    await connect(OTHER_STEAM_ID);
    await runJobs();

    expect(server.db.select().from(connection).all()).toHaveLength(2);
  });
});

describe("the nightly sync", () => {
  it("visits connections that can be synced and skips the ones waiting for a person", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const member = await server.createMember(cookie);
    steam.owned[OTHER_STEAM_ID] = undefined;
    await connect(OTHER_STEAM_ID, member.cookie);
    await runJobs();
    expect((await card(member.cookie)).connection?.status).toBe("private");

    server.jobs.enqueue("library.syncAll", {});
    await server.jobs.runNext();
    const queued = server.db
      .select({ payload: job.payload })
      .from(job)
      .where(and(eq(job.type, "library.sync"), eq(job.status, "queued")))
      .all();
    expect(queued.map(({ payload }) => (payload as { userId: string }).userId)).toEqual([userId]);
  });
});

describe("removing an imported game", () => {
  it("keeps it out on the next sync, until it is added again by hand", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const [portal] = await libraryItems();
    const gameId = portal?.gameId ?? "";

    await server.request("/api/library/remove", { body: { gameId }, cookie });
    await sync(await connectionId());
    await runJobs();
    expect(await libraryItems()).toEqual([]);
    expect(items()[0]?.state).toBe("removed");

    await server.request("/api/library/set", { body: { gameId, status: "playing" }, cookie });
    expect(items()[0]?.state).toBe("matched");
    expect((await libraryItems())[0]).toMatchObject({ status: "playing", minutes: 1860 });
  });
});

describe("sorting out what wasn't found", () => {
  interface ItemsBody {
    items: { id: string; name: string; minutes: number }[];
    nextCursor: string | null;
    counts: { unmatched: number; hidden: number };
  }

  async function listItems(state: string, as = cookie, query = ""): Promise<ItemsBody> {
    const id = (await card(as)).connection?.id ?? "";
    const response = await server.request(
      `/api/connections/items?connectionId=${id}&state=${state}${query}`,
      { cookie: as },
    );
    expect(response.status).toBe(200);
    return (await response.json()) as ItemsBody;
  }

  const post = async (path: string, body: object, as = cookie) =>
    server.request(`/api/connections/items/${path}`, { body, cookie: as });

  async function findInCatalog(q: string): Promise<string> {
    const response = await server.request(`/api/catalog/search?q=${encodeURIComponent(q)}`, {
      cookie,
    });
    const { games } = (await response.json()) as { games: { id: string; name: string }[] };
    const found = games.find(({ name }) => name === q);
    if (!found) throw new Error(`${q} is not in the catalog`);
    return found.id;
  }

  beforeEach(async () => {
    steam.owned[STEAM_ID] = [
      owned(620, "Portal 2", 1860),
      owned(2280, "Doom", 5),
      owned(280, "Half-Life: Source", 600),
      owned(431960, "Wallpaper Engine", 3000),
    ];
    await connect(STEAM_ID);
    await runJobs();
  });

  it("lists the games nothing was found for, by name, with their counts", async () => {
    expect((await card()).connection?.unmatchedCount).toBe(3);
    expect(await listItems("unmatched")).toEqual({
      items: [
        expect.objectContaining({ name: "Doom", minutes: 5 }),
        expect.objectContaining({ name: "Half-Life: Source", minutes: 600 }),
        expect.objectContaining({ name: "Wallpaper Engine", minutes: 3000 }),
      ],
      nextCursor: null,
      counts: { unmatched: 3, hidden: 0 },
    });
  });

  it("pages through a long list without skipping what was sorted out meanwhile", async () => {
    const first = await listItems("unmatched", cookie, "&limit=2");
    expect(first.items.map(({ name }) => name)).toEqual(["Doom", "Half-Life: Source"]);
    await post("hide", { itemId: first.items[0]?.id });

    const rest = await listItems("unmatched", cookie, `&limit=2&cursor=${first.nextCursor ?? ""}`);
    expect(rest.items.map(({ name }) => name)).toEqual(["Wallpaper Engine"]);
    expect(rest.nextCursor).toBeNull();
  });

  it("adds the game picked in the catalog, for this person only", async () => {
    const { cookie: otherCookie } = await server.createMember(cookie);
    expect((await connect(STEAM_ID, otherCookie)).status).toBe(200);
    await runJobs();

    const halfLife = (await listItems("unmatched")).items.find(({ name }) =>
      name.startsWith("Half-Life"),
    );
    const gameId = await findInCatalog("Half-Life");
    expect((await post("bind", { itemId: halfLife?.id, gameId })).status).toBe(200);

    expect((await listItems("unmatched")).items.map(({ name }) => name)).toEqual([
      "Doom",
      "Wallpaper Engine",
    ]);
    expect((await libraryItems()).find((item) => item.gameId === gameId)).toMatchObject({
      status: "unsorted",
      minutes: 600,
    });
    expect(items().find(({ id }) => id === halfLife?.id)).toMatchObject({
      state: "matched",
      matchedBy: "user",
    });
    // A guess of one person is not a link for the whole server.
    const links = server.db
      .select()
      .from(gameExternalId)
      .where(and(eq(gameExternalId.provider, "steam"), eq(gameExternalId.externalId, "280")))
      .all();
    expect(links).toEqual([]);
    expect((await listItems("unmatched", otherCookie)).items.map(({ name }) => name)).toContain(
      "Half-Life: Source",
    );
  });

  it("keeps the status of a game that was in the collection already", async () => {
    const gameId = await findInCatalog("Half-Life");
    await server.request("/api/library/set", { body: { gameId, status: "completed" }, cookie });

    const halfLife = (await listItems("unmatched")).items[1];
    await post("bind", { itemId: halfLife?.id, gameId });

    expect((await libraryItems()).find((item) => item.gameId === gameId)).toMatchObject({
      status: "completed",
      minutes: 600,
    });
  });

  it("hides a game and brings it back, and a sync leaves hidden games alone", async () => {
    const wallpaper = (await listItems("unmatched")).items[2];
    expect((await post("hide", { itemId: wallpaper?.id })).status).toBe(200);
    expect(await listItems("hidden")).toMatchObject({
      items: [{ name: "Wallpaper Engine" }],
      counts: { unmatched: 2, hidden: 1 },
    });

    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect((await listItems("hidden")).items.map(({ name }) => name)).toEqual(["Wallpaper Engine"]);
    expect((await card()).connection?.unmatchedCount).toBe(2);

    expect((await post("unhide", { itemId: wallpaper?.id })).status).toBe(200);
    expect((await listItems("unmatched")).counts).toEqual({ unmatched: 3, hidden: 0 });
  });

  it("refuses someone else's items, a game not in the catalog and a second change", async () => {
    const { cookie: otherCookie } = await server.createMember(cookie);
    const [doom] = (await listItems("unmatched")).items;
    const gameId = await findInCatalog("Half-Life");

    expect((await post("hide", { itemId: doom?.id }, otherCookie)).status).toBe(404);
    expect((await post("bind", { itemId: doom?.id, gameId }, otherCookie)).status).toBe(404);
    expect((await post("bind", { itemId: doom?.id, gameId: randomUUIDv7() })).status).toBe(404);
    expect((await post("unhide", { itemId: doom?.id })).status).toBe(404);

    const id = await connectionId();
    const response = await server.request(
      `/api/connections/items?connectionId=${id}&state=unmatched`,
      { cookie: otherCookie },
    );
    expect(response.status).toBe(404);
  });
});

describe("removing imported games in bulk", () => {
  it("keeps them out on the next sync", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const [portal] = await libraryItems();

    await server.request("/api/library/bulk/remove", {
      body: { selection: { ids: [portal?.gameId] } },
      cookie,
    });
    await sync(await connectionId());
    await runJobs();

    expect(await libraryItems()).toEqual([]);
    expect(items()[0]?.state).toBe("removed");
  });
});

describe("recently played", () => {
  const daysAgo = (days: number) => new Date(clock.getTime() - days * DAY * 1000);

  async function recent() {
    const response = await server.request("/api/connections/recently-played", { cookie });
    return (await response.json()) as { games: { gameId: string; name: string }[]; more: number };
  }

  beforeEach(async () => {
    steam.owned[STEAM_ID] = [
      owned(620, "Portal 2", 100, daysAgo(1)),
      owned(1145360, "Hades", 100, daysAgo(3)),
      owned(292030, "The Witcher 3: Wild Hunt", 100, daysAgo(20)),
    ];
    await connect(STEAM_ID);
    await runJobs();
  });

  it("lists unsorted and wanted games started in the last two weeks, latest first", async () => {
    expect((await recent()).games.map(({ name }) => name)).toEqual(["Portal 2", "Hades"]);

    const hades = (await recent()).games[1]?.gameId ?? "";
    await server.request("/api/library/set", {
      body: { gameId: hades, status: "playing" },
      cookie,
    });
    expect((await recent()).games.map(({ name }) => name)).toEqual(["Portal 2"]);
  });

  it("hides games until they are started again", async () => {
    const { games } = await recent();
    await server.request("/api/connections/recently-played/dismiss", {
      body: { gameIds: games.map(({ gameId }) => gameId) },
      cookie,
    });
    expect((await recent()).games).toEqual([]);

    clock = new Date(clock.getTime() + DAY * 1000);
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 160, clock)];
    await sync(await connectionId());
    await runJobs();
    expect((await recent()).games.map(({ name }) => name)).toEqual(["Portal 2"]);
  });
});

describe("the time zone", () => {
  it("is kept once the browser reports it, and a made-up one is refused", async () => {
    const set = async (timeZone: string) =>
      server.request("/api/connections/time-zone", { body: { timeZone }, cookie });

    expect((await set("Mars/Olympus")).status).toBe(400);
    expect((await set("Europe/Kyiv")).status).toBe(200);
    const response = await server.request("/api/connections", { cookie });
    expect(await response.json()).toMatchObject({ timeZone: "Europe/Kyiv" });
  });
});

describe("the avatar", () => {
  it("is kept on the server and shown only to the person it belongs to", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const avatarUrl = (await card()).connection?.avatarUrl ?? "";
    expect(avatarUrl).toMatch(/^\/api\/connections\/avatar\/.+\?v=(ab12){10}$/u);

    const own = await server.request(avatarUrl, { cookie });
    expect(own.status).toBe(200);
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(AVATAR_BYTES);

    const member = await server.createMember(cookie);
    expect((await server.request(avatarUrl, { cookie: member.cookie })).status).toBe(404);
    expect((await server.request(avatarUrl)).status).toBe(401);
  });

  it("is never fetched from anywhere but Steam's avatar server", async () => {
    steam.avatar = "https://example.com/avatar.jpg";
    await connect(STEAM_ID);
    await runJobs();

    expect((await card()).connection?.avatarUrl).toBeNull();
    const asked = fetch.mock.calls.map(([input]) =>
      input instanceof URL ? input.href : typeof input === "string" ? input : input.url,
    );
    expect(asked.some((url) => url.includes("example.com"))).toBe(false);
  });
});

describe("runs that go wrong", () => {
  it("ends the run when a portion is given up, and leaves its games for the next sync", async () => {
    igdbDown = true;
    await connect(STEAM_ID);
    for (let turn = 0; turn < 8; turn += 1) {
      await runJobs();
      clock = new Date(clock.getTime() + 60 * 60_000);
    }

    const match = server.db.select().from(job).where(eq(job.type, "library.match")).get();
    expect(match).toMatchObject({ status: "failed", attempts: 5 });
    expect((await card()).connection).toMatchObject({ status: "ok", progress: null });
    expect(items().every(({ state }) => state === "pending")).toBe(true);

    igdbDown = false;
    await sync(await connectionId());
    await runJobs();
    expect(items()[0]?.state).toBe("matched");
  });

  it("brings new games when a sync starts while an import is still matching", async () => {
    await connect(STEAM_ID);
    // The first sync only queues the matching, which hasn't run yet.
    await server.jobs.runNext();
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1860), owned(1145360, "Hades", 0)];
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();

    expect((await libraryItems()).map(({ name }) => name)).toEqual(["Hades", "Portal 2"]);
    expect((await card()).connection).toMatchObject({ status: "ok" });
  });

  it("shows sync now as started at once, so the screen keeps watching", async () => {
    await connect(STEAM_ID);
    await runJobs();

    const response = await sync(await connectionId());
    expect(await response.json()).toMatchObject({ status: "pending" });
  });
});

describe("disconnecting during an import", () => {
  it("stays disconnected, and the import's leftover matching adds no games", async () => {
    await connect(STEAM_ID);
    await server.jobs.runNext();
    await disconnect(await connectionId());
    await runJobs();

    expect(server.db.select().from(connection).all()).toEqual([
      expect.objectContaining({ status: "disconnected" }),
    ]);
    expect((await card()).connection).toBeNull();
    expect(await libraryItems()).toEqual([]);
    expect(items().map(({ state }) => state)).toEqual(["pending"]);
  });
});

describe("sync now after Steam failed", () => {
  it("runs the waiting retry now instead of after its pause", async () => {
    steam.failure = 500;
    await connect(STEAM_ID);
    await runJobs();
    steam.failure = undefined;

    await sync(await connectionId());
    await runJobs();
    expect((await card()).connection).toMatchObject({ status: "ok", gameCount: 1 });
  });
});

const asked = (method: string) =>
  fetch.mock.calls.some(([input]) =>
    (input instanceof URL ? input.href : typeof input === "string" ? input : input.url).includes(
      method,
    ),
  );

describe("disconnecting while Steam is being asked", () => {
  /** Holds back Steam's answer to `method`, and waits until the server has asked for it. */
  async function holdSteam(method: string, start: () => Promise<unknown>) {
    let release!: () => void;
    steam.hold = {
      method,
      until: new Promise((resolve) => {
        release = resolve;
      }),
    };
    fetch.mockClear();
    const running = start();
    await vi.waitFor(() => {
      expect(asked(method)).toBe(true);
    });
    return async () => {
      steam.hold = undefined;
      release();
      await running;
    };
  }

  it.each([
    ["no new games", () => undefined],
    ["a hidden profile", () => (steam.owned[STEAM_ID] = undefined)],
    ["a Steam failure", () => (steam.failure = 500)],
  ])("stays disconnected after %s", async (_case, answerWith) => {
    await connect(STEAM_ID);
    await runJobs();
    const id = await connectionId();
    await sync(id);

    const finish = await holdSteam("GetOwnedGames", () => server.jobs.runNext());
    await disconnect(id);
    answerWith();
    await finish();
    await runJobs();

    expect(server.db.select().from(connection).all()).toEqual([
      expect.objectContaining({ status: "disconnected" }),
    ]);
  });

  it("writes nothing from an answer that comes after disconnecting", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const id = await connectionId();
    clock = new Date("2026-11-11T12:00:00Z");
    steam.owned[STEAM_ID] = [owned(620, "Portal 2", 1900), owned(1145360, "Hades", 0)];
    await sync(id);

    const finish = await holdSteam("GetOwnedGames", () => server.jobs.runNext());
    await disconnect(id);
    await finish();
    await runJobs();

    expect(snapshots().map(({ date }) => date)).toEqual(["2026-11-10"]);
    expect(items().map(({ name }) => name)).toEqual(["Portal 2"]);
  });

  it("doesn't fold a disconnected name into the account connected before", async () => {
    await connect(STEAM_ID);
    await runJobs();
    const earlier = await connectionId();
    await disconnect(earlier);
    await connect("robinwalker");

    const finish = await holdSteam("ResolveVanityURL", () => server.jobs.runNext());
    await disconnect(await connectionId());
    await finish();
    await runJobs();

    const rows = server.db.select().from(connection).all();
    expect(rows.map(({ status }) => status)).toEqual(["disconnected", "disconnected"]);
    expect(rows.find(({ id }) => id === earlier)?.profileInput).toBe(STEAM_ID);
  });

  it("adds no games from IGDB answers that come after disconnecting", async () => {
    steam.owned[STEAM_ID] = [owned(504230, "Celeste", 40), owned(2280, "Doom", 5)];
    await connect(STEAM_ID);
    await server.jobs.runNext();

    const finish = await holdSteam("external_games", () => server.jobs.runNext());
    await disconnect(await connectionId());
    await finish();
    await runJobs();

    expect(await libraryItems()).toEqual([]);
    expect(items().every(({ state }) => state === "pending")).toBe(true);
  });

  it("finishes the import when the same account is connected again meanwhile", async () => {
    await connect(STEAM_ID);
    const finish = await holdSteam("GetOwnedGames", () => server.jobs.runNext());
    await disconnect(await connectionId());
    await connect(STEAM_ID);
    await finish();
    await runJobs();

    expect((await card()).connection).toMatchObject({ status: "ok", gameCount: 1 });
  });
});

describe("connecting again in the middle of matching", () => {
  it("keeps showing the import until every portion is done", async () => {
    steam.owned[STEAM_ID] = Array.from({ length: 250 }, (_, index) =>
      owned(900_000 + index, `Game ${String(index)}`, 10),
    );
    // Known to the server already, so matching needs no trips to IGDB.
    for (let index = 0; index < 250; index += 1) {
      const id = randomUUIDv7();
      server.db
        .insert(game)
        .values({
          id,
          name: `Game ${String(index)}`,
          genres: [],
          platforms: [],
          igdbUrl: "u",
          fetchedAt: clock,
        })
        .run();
      server.db
        .insert(gameExternalId)
        .values({ gameId: id, provider: "steam", externalId: String(900_000 + index) })
        .run();
    }
    await connect(STEAM_ID);
    await server.jobs.runNext();
    await server.jobs.runNext();
    await disconnect(await connectionId());
    await connect(STEAM_ID);

    // Not finished at any step until the queue is through: the old run's portions don't count.
    while (await server.jobs.runNext()) {
      // The covers come after the import and are not a part of it.
      const queued = server.db
        .select()
        .from(job)
        .where(eq(job.status, "queued"))
        .all()
        .filter(({ type }) => type !== "library.covers");
      if (queued.length > 0) expect((await card()).connection?.status).not.toBe("ok");
    }
    expect((await card()).connection).toMatchObject({ status: "ok", progress: null });
    const counts = await server.request("/api/library/counts", { cookie });
    expect(await counts.json()).toMatchObject({ all: 250, unsorted: 250 });
  });
});
