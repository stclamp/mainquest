import { achievementList, job } from "@mainquest/db";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const STEAM_KEY = "steam-key-0123456789";
const IGDB_KEYS = { igdbClientId: "client", igdbClientSecret: "secret" };
const STEAM_ID = "76561197960435530";
const OTHER_STEAM_ID = "76561197960287930";
const STALKER = "1643320";
const STALKER_IGDB = 119277;
// The host the schema names; the server fetches from the one Steam's own pages use.
const SCHEMA_ICON_HOST = `https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/${STALKER}`;

interface Definition {
  id: string;
  hidden: boolean;
  name: string;
  detail: string;
  icon: string;
  rate: string;
}

// What Steam answered for "S.T.A.L.K.E.R. 2: Heart of Chornobyl" on 2026-11-11, cut down to one
// achievement of each kind. The schema gives no text for hidden ones, in either language; only
// the summaries of what a person earned do. The Russian texts are marked rather than written out.
const ACHIEVEMENTS: Definition[] = [
  {
    id: "Progressive_DoHeadshots",
    hidden: false,
    name: "Clincher",
    detail: "100 enemies shot in the head. Not bad for a head start…",
    icon: "029c54c3594397dc6c3d9295f963bfaba4eb22a7.jpg",
    rate: "58.0",
  },
  {
    id: "Progressive_DoStealthKills",
    hidden: false,
    name: "Goodnight",
    detail: "Get 20 covert kills. The Zone likes it quiet.",
    icon: "b6b06128603f7a0d9f5e69d5e9665a8f565a0410.jpg",
    rate: "5.4",
  },
  {
    id: "GoodbyeLesserZone",
    hidden: true,
    name: "Good hunting, stalker",
    detail:
      "Leave the Lesser Zone to go Scanner-hunting. More miracles await, and more dangers, too.",
    icon: "e3a977842d702b1e11eb9de65aad46f08df3ca49.jpg",
    rate: "63.6",
  },
  {
    id: "EndingKorshunov",
    hidden: true,
    name: "Brave new world",
    detail: "An ending nobody who hasn't earned it gets to read",
    icon: "297a713728614d2b333611b5b067a2f36a403ce0.jpg",
    rate: "7.3",
  },
];

interface Steam {
  achievements: Definition[];
  /** Achievement IDs each account has, with the moment in seconds; 0 is earned without a date. */
  earned: Record<string, Record<string, number>>;
  /** The address Steam gives for the icon of the first achievement; no other host is fetched. */
  oddIcon: string | undefined;
  failure: number | undefined;
  /** How many schema requests in a row Steam answers with no achievements, as it does once in a while. */
  emptySchemas: number;
}

let steam: Steam;
let clock: Date;
let server: TestServer;
let cookie: string;
let icon: Uint8Array;

const text = (value: string, language: string) =>
  language === "russian" ? `[ru] ${value}` : value;

function iconOf(item: Definition, index: number) {
  return index === 0 && steam.oddIcon !== undefined
    ? steam.oddIcon
    : `${SCHEMA_ICON_HOST}/${item.icon}`;
}

function answerSteam(url: URL): Response {
  const steamId = url.searchParams.get("steamid") ?? url.searchParams.get("steamids") ?? "";
  const language = url.searchParams.get("l") ?? url.searchParams.get("language") ?? "english";
  const has = steam.earned[steamId] ?? {};
  if (url.pathname.includes("GetPlayerSummaries")) {
    return Response.json({ response: { players: [{ steamid: steamId, personaname: "Robin" }] } });
  }
  if (url.pathname.includes("GetOwnedGames")) {
    const games = [{ appid: Number(STALKER), name: "S.T.A.L.K.E.R. 2", playtime_forever: 12480 }];
    return Response.json({ response: { game_count: games.length, games } });
  }
  if (steam.failure !== undefined && !url.pathname.includes("GetTopAchievementsForGames")) {
    return new Response("busy", { status: steam.failure });
  }
  if (url.pathname.includes("GetTopAchievementsForGames")) {
    // Earned ones only, by name and icon file, without the ID or the moment.
    return Response.json({
      response: {
        games: [
          {
            appid: Number(STALKER),
            total_achievements: steam.achievements.length,
            achievements: steam.achievements
              .filter(({ id }) => id in has)
              .map((item, bit) => ({
                statid: 1,
                bit,
                name: text(item.name, language),
                desc: text(item.detail, language),
                icon: item.icon,
                icon_gray: item.icon,
                hidden: item.hidden,
                player_percent_unlocked: item.rate,
              })),
          },
        ],
      },
    });
  }
  if (url.pathname.includes("GetSchemaForGame") && steam.emptySchemas > 0) {
    steam.emptySchemas -= 1;
    return Response.json({ game: {} });
  }
  if (url.pathname.includes("GetSchemaForGame")) {
    return Response.json({
      game: {
        gameName: "S.T.A.L.K.E.R. 2: Heart of Chornobyl",
        availableGameStats: {
          achievements: steam.achievements.map((item, index) => ({
            name: item.id,
            defaultvalue: 0,
            displayName: text(item.name, language),
            hidden: item.hidden ? 1 : 0,
            ...(item.hidden ? {} : { description: text(item.detail, language) }),
            icon: iconOf(item, index),
            icongray: iconOf(item, index),
          })),
        },
      },
    });
  }
  if (url.pathname.includes("GetPlayerAchievements")) {
    return Response.json({
      playerstats: {
        steamID: steamId,
        gameName: "S.T.A.L.K.E.R. 2: Heart of Chornobyl",
        success: true,
        achievements: steam.achievements.map(({ id }) => ({
          apiname: id,
          achieved: id in has ? 1 : 0,
          unlocktime: has[id] ?? 0,
        })),
      },
    });
  }
  if (url.pathname.includes("GetGlobalAchievementPercentagesForApp")) {
    return Response.json({
      achievementpercentages: {
        achievements: steam.achievements.map(({ id, rate }) => ({ name: id, percent: rate })),
      },
    });
  }
  return new Response("not found", { status: 404 });
}

function answerIgdb(url: string): Response {
  if (url.endsWith("/external_games")) {
    return Response.json([{ id: 1, game: STALKER_IGDB, uid: STALKER }]);
  }
  return Response.json([
    {
      id: STALKER_IGDB,
      name: "S.T.A.L.K.E.R. 2: Heart of Chornobyl",
      url: "https://www.igdb.com/games/stalker-2",
    },
  ]);
}

const fetch = vi.fn<typeof globalThis.fetch>((input) => {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") return Promise.resolve(answerIgdb(url.href));
  if (url.hostname === "shared.akamai.steamstatic.com" || url.hostname === "evil.example") {
    return Promise.resolve(new Response(icon, { headers: { "content-type": "image/jpeg" } }));
  }
  return Promise.resolve(answerSteam(url));
});

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const calls = (pattern: RegExp) =>
  fetch.mock.calls.filter(([input]) => pattern.test(addressOf(input))).length;

const SCHEMA_CALLS = /GetSchemaForGame/u;
const PLAYER_CALLS = /GetPlayerAchievements/u;
const RATE_CALLS = /GetGlobalAchievementPercentagesForApp/u;
const STEAM_API = /api\.steampowered\.com/u;

async function runJobs(limit = 200) {
  for (let turn = 0; turn < limit; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

async function connect(asCookie: string, steamId: string) {
  const response = await server.request("/api/connections/connect", {
    body: { provider: "steam", profile: steamId },
    cookie: asCookie,
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { id: string }).id;
}

async function gameId(asCookie = cookie): Promise<string> {
  const list = await server.request("/api/library?sort=name", { cookie: asCookie });
  const [found] = ((await list.json()) as { items: { gameId: string }[] }).items;
  if (!found) throw new Error("The game is not in the collection");
  return found.gameId;
}

interface Achievement {
  id: string;
  type: string | null;
  hidden: boolean;
  name: string;
  detail: string;
  iconUrl: string | null;
  earned: boolean;
  earnedAt: string | null;
  rate: number | null;
}

interface ListSet {
  id: string;
  provider: string;
  state: string;
  groups: { id: string; name: string | null; achievements: Achievement[] }[];
}

async function listOf(language = "en", asCookie = cookie) {
  const response = await server.request(
    `/api/connections/achievements?gameId=${await gameId(asCookie)}&language=${language}`,
    { cookie: asCookie },
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { sets: ListSet[] }).sets;
}

const itemsOf = (sets: ListSet[]) =>
  sets.flatMap(({ groups }) => groups.flatMap(({ achievements }) => achievements));

const syncNextDay = async (id: string) => {
  clock = new Date(clock.getTime() + 25 * 60 * 60_000);
  await server.request("/api/connections/sync", { body: { id }, cookie });
  await runJobs();
};

beforeAll(async () => {
  icon = new Uint8Array(
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#663399" } })
      .jpeg()
      .toBuffer(),
  );
});

beforeEach(async () => {
  clock = new Date("2026-11-11T12:00:00Z");
  steam = {
    achievements: [...ACHIEVEMENTS],
    earned: {
      [STEAM_ID]: { Progressive_DoHeadshots: 1732222274, GoodbyeLesserZone: 1732224351 },
      [OTHER_STEAM_ID]: { GoodbyeLesserZone: 0 },
    },
    oddIcon: undefined,
    failure: undefined,
    emptySchemas: 0,
  };
  fetch.mockClear();
  server = createTestServer({
    fetch,
    environmentKeys: { steamApiKey: STEAM_KEY, ...IGDB_KEYS },
    steamPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
  });
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("the achievement list of a Steam game", () => {
  it("loads after the import in Steam's order, with dates, rarity and hidden ones", async () => {
    await connect(cookie, STEAM_ID);
    await runJobs();

    const sets = await listOf();
    expect(sets).toMatchObject([{ id: STALKER, provider: "steam", state: "ready" }]);
    expect(sets[0]?.groups.map(({ name }) => name)).toEqual([null]);
    const [clincher, goodnight, hunting, ending] = itemsOf(sets);
    expect(clincher).toMatchObject({
      type: null,
      name: "Clincher",
      detail: "100 enemies shot in the head. Not bad for a head start…",
      earned: true,
      earnedAt: "2024-11-21T20:51:14.000Z",
      rate: 58,
    });
    expect(clincher?.iconUrl).toMatch(/^\/api\/connections\/trophy-icon\/[0-9a-f]{32}$/u);
    expect(goodnight).toMatchObject({ earned: false, earnedAt: null, rate: 5.4 });
    // Earned and hidden: its text comes from the summary of what the person earned.
    expect(hunting).toMatchObject({
      hidden: true,
      earned: true,
      detail:
        "Leave the Lesser Zone to go Scanner-hunting. More miracles await, and more dangers, too.",
    });
    // Not earned and hidden: Steam tells its name, but no one its text.
    expect(ending).toMatchObject({
      hidden: true,
      earned: false,
      name: "Brave new world",
      detail: "",
    });
  });

  it("speaks the interface's language", async () => {
    await connect(cookie, STEAM_ID);
    await runJobs();

    const items = itemsOf(await listOf("ru"));
    expect(items.map(({ name }) => name)).toEqual([
      "[ru] Clincher",
      "[ru] Goodnight",
      "[ru] Good hunting, stalker",
      "[ru] Brave new world",
    ]);
    expect(items[2]?.detail).toBe(
      "[ru] Leave the Lesser Zone to go Scanner-hunting. More miracles await, and more dangers, too.",
    );
  });

  it("asks for a game's schema once for the server, then only for what each person has", async () => {
    await connect(cookie, STEAM_ID);
    await runJobs();
    expect([calls(SCHEMA_CALLS), calls(PLAYER_CALLS), calls(RATE_CALLS)]).toEqual([2, 1, 1]);

    const member = await server.createMember(cookie);
    await connect(member.cookie, OTHER_STEAM_ID);
    await runJobs();

    expect([calls(SCHEMA_CALLS), calls(PLAYER_CALLS), calls(RATE_CALLS)]).toEqual([2, 2, 2]);
    // The hidden one this person earned was told by the first, and is the same for everyone.
    const hunting = itemsOf(await listOf("en", member.cookie))[2];
    expect(hunting).toMatchObject({ earned: true, earnedAt: null });
    expect(hunting?.detail).toMatch(/^Leave the Lesser Zone/u);
  });

  it("keeps a hidden achievement's text from those who didn't earn it, though another did", async () => {
    steam.earned[OTHER_STEAM_ID] = {};
    steam.earned[STEAM_ID] = { ...steam.earned[STEAM_ID], EndingKorshunov: 1734880027 };
    await connect(cookie, STEAM_ID);
    await runJobs();
    expect(itemsOf(await listOf())[3]?.detail).toBe(
      "An ending nobody who hasn't earned it gets to read",
    );

    const member = await server.createMember(cookie);
    await connect(member.cookie, OTHER_STEAM_ID);
    await runJobs();

    const ending = itemsOf(await listOf("en", member.cookie))[3];
    expect(ending).toMatchObject({ hidden: true, earned: false, name: "Brave new world" });
    expect(ending?.detail).toBe("");
  });

  it("asks again for a schema that came back empty, rather than keeping it", async () => {
    steam.emptySchemas = 2;
    await connect(cookie, STEAM_ID);
    for (let turn = 0; turn < 3; turn += 1) {
      await runJobs();
      clock = new Date(clock.getTime() + 60 * 60_000);
    }

    // Two empty answers in English, then the schema in both languages.
    expect(calls(SCHEMA_CALLS)).toBe(4);
    expect(itemsOf(await listOf())).toHaveLength(4);
  });

  it("asks again only when the counts changed, and for the schema when the total did", async () => {
    const id = await connect(cookie, STEAM_ID);
    await runJobs();

    await syncNextDay(id);
    expect([calls(SCHEMA_CALLS), calls(PLAYER_CALLS)]).toEqual([2, 1]);

    steam.earned[STEAM_ID] = { ...steam.earned[STEAM_ID], Progressive_DoStealthKills: 1762000000 };
    await syncNextDay(id);
    expect([calls(SCHEMA_CALLS), calls(PLAYER_CALLS)]).toEqual([2, 2]);
    expect(itemsOf(await listOf())[1]?.earned).toBe(true);

    steam.achievements.push({
      id: "NewAchievement",
      hidden: false,
      name: "New",
      detail: "Added by an update",
      icon: "aaaa.jpg",
      rate: "0.1",
    });
    await syncNextDay(id);
    expect([calls(SCHEMA_CALLS), calls(PLAYER_CALLS)]).toEqual([4, 3]);
    const items = itemsOf(await listOf());
    expect(items).toHaveLength(5);
    // The text a person's earned achievement brought survives a new schema without it.
    expect(items[2]?.detail).toMatch(/^Leave the Lesser Zone/u);
  });

  it("shows a failure once Steam keeps failing, and the connection stays fine", async () => {
    steam.failure = 500;
    await connect(cookie, STEAM_ID);
    for (let turn = 0; turn < 10; turn += 1) {
      clock = new Date(clock.getTime() + 60 * 60_000);
      await runJobs();
    }

    expect((await listOf())[0]?.state).toBe("failed");
    const card = await server.request("/api/connections", { cookie });
    expect(JSON.stringify(await card.json())).toContain('"status":"ok"');
  });

  it("gives up at once when Steam refuses the profile", async () => {
    steam.failure = 403;
    await connect(cookie, STEAM_ID);
    await runJobs();

    expect((await listOf())[0]?.state).toBe("failed");
    expect(calls(SCHEMA_CALLS)).toBe(1);
  });

  it("keeps the loaded list after disconnecting and asks for nothing more", async () => {
    const id = await connect(cookie, STEAM_ID);
    await runJobs();
    await server.request("/api/connections/disconnect", { body: { id }, cookie });
    server.db.update(achievementList).set({ loadedUpdatedAt: "stale" }).run();
    const before = calls(STEAM_API);

    const [set] = await listOf();
    await runJobs();
    expect(set?.state).toBe("ready");
    expect(calls(STEAM_API)).toBe(before);
  });

  it("keeps the key out of logs and the queue", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    steam.failure = 500;
    await connect(cookie, STEAM_ID);
    await runJobs();

    expect(JSON.stringify(logged.mock.calls)).not.toContain(STEAM_KEY);
    expect(JSON.stringify(server.db.select().from(job).all())).not.toContain(STEAM_KEY);
    logged.mockRestore();
  });
});

describe("Steam achievement icons", () => {
  it("serves a WebP of Steam's icon from its current host, at Steam's own size", async () => {
    await connect(cookie, STEAM_ID);
    await runJobs();
    const iconUrl = itemsOf(await listOf())[0]?.iconUrl ?? "";

    const response = await server.request(iconUrl, { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect([width, height]).toEqual([64, 64]);
    // The old host the schema names has lost some icons, so it is never asked.
    expect(calls(/shared\.akamai\.steamstatic\.com\/community_assets\/images\/apps\//u)).toBe(1);
    expect(calls(/steamcdn-a\.akamaihd\.net/u)).toBe(0);
  });

  it("never fetches an icon from any host but Steam's", async () => {
    steam.oddIcon = "https://evil.example/icon.jpg";
    await connect(cookie, STEAM_ID);
    await runJobs();

    expect(itemsOf(await listOf())[0]?.iconUrl).toBeNull();
    expect(calls(/evil\.example/u)).toBe(0);
  });
});
