import { achievementList, achievementSummary, job, providerUsage } from "@mainquest/db";
import { and, eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const NPSSO = "npsso-token-0123456789-0123456789-0123456789-0123456789-0123";
const ACCESS_TOKEN = "access-token-abc";
const IGDB_KEYS = { igdbClientId: "client", igdbClientSecret: "secret" };
const REDIRECT = "com.scee.psxandroid.scecompcall://redirect";
const ICON_HOST = "https://psnobj.prod.dl.playstation.net/psnobj";
const GOW = "NPWR22392_00";
// A low ceiling, so a few dozen sets are enough to outrun the day.
const DAILY_REQUESTS = 60;
const MANY = 40;

interface SonyGame {
  titleId: string;
  conceptId: number;
  igdbId: number;
  name: string;
  setId: string;
  service: string;
  hasGroups: boolean;
  updatedAt: string;
}

interface Sony {
  /** Online ID → account ID. */
  profiles: Record<string, string>;
  games: SonyGame[];
  /** Trophy IDs each account has, by set. */
  earned: Record<string, Record<string, number[]>>;
  /** Trophies Sony marks earned without a date. */
  undated: number[];
  /** The address Sony gives for the icon of trophy 2; another host must never be fetched. */
  oddIcon: string | undefined;
  failOn: string | undefined;
}

let sony: Sony;
let clock: Date;
let server: TestServer;
let cookie: string;
let iconPng: Uint8Array;
let iconJpeg: Uint8Array;
/** What Sony's file host says its icons are. */
let iconType: "image/png" | "image/jpeg";

// What Sony answered for "God of War Ragnarök" on 2026-11-11, cut down to four trophies. The
// Russian texts are marked rather than written out, which keeps the test readable to anyone.
const DEFINITIONS = {
  en: [
    [0, "platinum", false, "The Bear and the Wolf", "Collect all Trophies", "default"],
    [
      1,
      "bronze",
      true,
      "The Florist",
      "Collect one flower from each of the nine realms",
      "default",
    ],
    [2, "bronze", false, "Brothers", "Complete the prologue", "default"],
    [3, "silver", false, "Valhalla", "Finish the Valhalla mode", "001"],
  ],
  ru: [
    [0, "platinum", false, "[ru] The Bear and the Wolf", "[ru] Collect all Trophies", "default"],
    [1, "bronze", true, "[ru] The Florist", "[ru] Collect one flower", "default"],
    // A game without a Russian text for one trophy gets it empty.
    [2, "bronze", false, "", "", "default"],
    [3, "silver", false, "[ru] Valhalla", "[ru] Finish the Valhalla mode", "001"],
  ],
} as const;

const GROUPS = {
  en: [
    ["default", "God of War Ragnarök"],
    ["001", "God of War Ragnarök: Valhalla"],
  ],
  ru: [
    ["default", "[ru] God of War Ragnarök"],
    ["001", "[ru] God of War Ragnarök: Valhalla"],
  ],
} as const;

const RATES: Record<number, string> = { 0: "7.8", 1: "11.3", 2: "63.9", 3: "28.9" };

function game(index: number, overrides: Partial<SonyGame> = {}): SonyGame {
  return {
    titleId: `PPSA${String(index).padStart(5, "0")}_00`,
    conceptId: 20000000 + index,
    igdbId: 50000 + index,
    name: `Game ${String(index)}`,
    setId: `NPWR${String(index).padStart(5, "0")}_00`,
    service: "trophy2",
    hasGroups: false,
    updatedAt: `2026-10-${String((index % 28) + 1).padStart(2, "0")}T10:00:00Z`,
    ...overrides,
  };
}

const RAGNAROK = game(1, {
  name: "God of War Ragnarök",
  setId: GOW,
  hasGroups: true,
  updatedAt: "2026-11-10T22:25:49Z",
});

function trophiesOf(setId: string, language: "en" | "ru") {
  const rows =
    setId === GOW
      ? DEFINITIONS[language]
      : ([[0, "bronze", false, `Trophy of ${setId}`, "Do it", "default"]] as const);
  return rows.map(([trophyId, type, hidden, name, detail, groupId]) => ({
    trophyId,
    trophyType: type,
    trophyHidden: hidden,
    trophyName: name,
    trophyDetail: detail,
    trophyGroupId: groupId,
    trophyIconUrl:
      trophyId === 2 && sony.oddIcon !== undefined
        ? sony.oddIcon
        : `${ICON_HOST}/${setId}/icon-${String(trophyId)}.png`,
  }));
}

function answerIgdb(url: string, query: string): Response {
  if (url.endsWith("/external_games")) {
    const uids = [...query.matchAll(/"(\d+)"/gu)].map(([, uid]) => uid ?? "");
    return Response.json(
      uids.flatMap((uid) => {
        const found = sony.games.find(({ conceptId }) => String(conceptId) === uid);
        return found ? [{ id: Number(uid), game: found.igdbId, uid }] : [];
      }),
    );
  }
  const ids = /where id = \(([\d,]+)\)/u.exec(query);
  if (ids) {
    const wanted = new Set((ids[1] ?? "").split(",").map(Number));
    return Response.json(
      sony.games
        .filter(({ igdbId }) => wanted.has(igdbId))
        .map(({ igdbId, name }) => ({ id: igdbId, name, url: `https://www.igdb.com/g/${name}` })),
    );
  }
  return Response.json([]);
}

function answerSony(url: URL, init: RequestInit | undefined): Response {
  if (sony.failOn !== undefined && url.href.includes(sony.failOn)) {
    return new Response("busy", { status: 503 });
  }
  if (url.pathname.endsWith("/oauth/authorize")) {
    return new Response(null, {
      status: 302,
      headers: { location: `${REDIRECT}/?code=v3.code&cid=1` },
    });
  }
  if (url.pathname.endsWith("/oauth/token")) {
    return Response.json({ access_token: ACCESS_TOKEN, expires_in: 3599 });
  }
  const headers = new Headers(init?.headers);
  if (headers.get("authorization") !== `Bearer ${ACCESS_TOKEN}`) {
    return Response.json({ error: { code: 1 } }, { status: 401 });
  }
  const language = headers.get("accept-language") === "ru-RU" ? "ru" : "en";

  const profile = /\/users\/([^/]+)\/profile2$/u.exec(url.pathname);
  if (profile) {
    const accountId = sony.profiles[decodeURIComponent(profile[1] ?? "")];
    if (accountId === undefined) return Response.json({}, { status: 404 });
    return Response.json({ profile: { onlineId: profile[1], accountId, avatarUrls: [] } });
  }
  const earned = /\/users\/(\d+)\/npCommunicationIds\/([^/]+)\/trophyGroups\/all\/trophies$/u.exec(
    url.pathname,
  );
  if (earned) {
    const [, accountId = "", setId = ""] = earned;
    const got = new Set(sony.earned[accountId]?.[setId] ?? []);
    return Response.json({
      trophies: trophiesOf(setId, "en").map(({ trophyId, trophyType, trophyHidden }) => ({
        trophyId,
        trophyType,
        trophyHidden,
        earned: got.has(trophyId),
        ...(got.has(trophyId) && !sony.undated.includes(trophyId)
          ? { earnedDateTime: "2026-10-18T13:19:28Z" }
          : {}),
        trophyEarnedRate: RATES[trophyId] ?? "50.0",
      })),
    });
  }
  const definitions = /\/npCommunicationIds\/([^/]+)\/trophyGroups\/all\/trophies$/u.exec(
    url.pathname,
  );
  if (definitions) {
    return Response.json({ trophies: trophiesOf(definitions[1] ?? "", language) });
  }
  const groups = /\/npCommunicationIds\/([^/]+)\/trophyGroups$/u.exec(url.pathname);
  if (groups) {
    return Response.json({
      trophyGroups: GROUPS[language].map(([trophyGroupId, trophyGroupName]) => ({
        trophyGroupId,
        trophyGroupName,
      })),
    });
  }
  if (url.pathname.endsWith("/titles/trophyTitles")) {
    const ids = (url.searchParams.get("npTitleIds") ?? "").split(",");
    return Response.json({
      titles: ids.map((npTitleId) => ({
        npTitleId,
        trophyTitles: sony.games
          .filter(({ titleId }) => titleId === npTitleId)
          .map(({ setId }) => ({ npCommunicationId: setId })),
      })),
    });
  }
  if (url.pathname.endsWith("/trophyTitles")) {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 800);
    return Response.json({
      trophyTitles: sony.games.slice(offset, offset + limit).map((item) => ({
        npServiceName: item.service,
        npCommunicationId: item.setId,
        trophySetVersion: "01.00",
        trophyTitleName: item.name,
        trophyTitlePlatform: "PS5",
        hasTrophyGroups: item.hasGroups,
        progress: 37,
        earnedTrophies: { bronze: 1, silver: 0, gold: 0, platinum: 0 },
        definedTrophies: { bronze: 2, silver: 1, gold: 0, platinum: 1 },
        lastUpdatedDateTime: item.updatedAt,
      })),
      totalItemCount: sony.games.length,
    });
  }
  if (url.pathname.endsWith("/titles")) {
    return Response.json({
      titles: sony.games.map(({ titleId, conceptId, name }) => ({
        titleId,
        name,
        concept: { id: conceptId },
        playDuration: "PT10H",
      })),
      nextOffset: null,
    });
  }
  return new Response("not found", { status: 404 });
}

const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") {
    return Promise.resolve(answerIgdb(url.href, typeof init?.body === "string" ? init.body : ""));
  }
  if (url.hostname === "psnobj.prod.dl.playstation.net" || url.hostname === "evil.example") {
    const bytes = iconType === "image/png" ? iconPng : iconJpeg;
    return Promise.resolve(new Response(bytes, { headers: { "content-type": iconType } }));
  }
  return Promise.resolve(answerSony(url, init));
});

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const calls = (pattern: RegExp) =>
  fetch.mock.calls.filter(([input]) => pattern.test(addressOf(input))).length;

// Every request the server's account makes: sign-in, profile, lists. Not the icons' file host.
const SONY = /ca\.account\.sony\.com|us-prof\.np\.community|m\.np\.playstation\.com/u;
const DEFINITION_CALLS = /\/trophy\/v1\/npCommunicationIds\/[^/]+\/trophyGroups\/all\/trophies/u;
const GROUP_CALLS = /\/trophy\/v1\/npCommunicationIds\/[^/]+\/trophyGroups\?/u;
const EARNED_CALLS = /\/users\/\d+\/npCommunicationIds\//u;

async function runJobs(limit = 2000) {
  for (let turn = 0; turn < limit; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

async function connect(asCookie: string, onlineId: string) {
  const response = await server.request("/api/connections/connect", {
    body: { provider: "psn", profile: onlineId },
    cookie: asCookie,
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { id: string }).id;
}

async function gameIdOf(asCookie: string, name: string): Promise<string> {
  const list = await server.request("/api/library?sort=name&limit=100", { cookie: asCookie });
  const items = ((await list.json()) as { items: { gameId: string; name: string }[] }).items;
  const found = items.find((item) => item.name === name);
  if (!found) throw new Error(`${name} is not in the collection`);
  return found.gameId;
}

interface Trophy {
  id: string;
  type: string | null;
  hidden: boolean;
  name: string;
  detail: string;
  iconUrl: string | null;
  earnedAt: string | null;
  rate: number | null;
}

interface ListSet {
  id: string;
  state: string;
  refreshing: boolean;
  earned: number;
  total: number;
  groups: { id: string; name: string | null; achievements: Trophy[] }[];
}

async function listOf(gameId: string, language = "en", asCookie = cookie) {
  const response = await server.request(
    `/api/connections/achievements?gameId=${gameId}&language=${language}`,
    { cookie: asCookie },
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { sets: ListSet[] }).sets;
}

const syncNextDay = async (id: string, asCookie = cookie) => {
  clock = new Date(clock.getTime() + 25 * 60 * 60_000);
  await server.request("/api/connections/sync", { body: { id }, cookie: asCookie });
  await runJobs();
};

beforeAll(async () => {
  iconPng = new Uint8Array(
    await sharp({
      create: { width: 512, height: 512, channels: 4, background: "#336699" },
    })
      .png()
      .toBuffer(),
  );
  iconJpeg = new Uint8Array(
    await sharp({ create: { width: 512, height: 512, channels: 3, background: "#663399" } })
      .jpeg()
      .toBuffer(),
  );
});

beforeEach(async () => {
  clock = new Date("2026-11-11T12:00:00Z");
  sony = {
    profiles: { Kratos_77: "1000000000000000001", Atreus_88: "1000000000000000002" },
    games: [RAGNAROK],
    earned: {
      "1000000000000000001": { [GOW]: [1, 2] },
      "1000000000000000002": { [GOW]: [0, 1, 2, 3] },
    },
    undated: [],
    oddIcon: undefined,
    failOn: undefined,
  };
  iconType = "image/png";
  fetch.mockClear();
  server = createTestServer({
    fetch,
    environmentKeys: { psnNpsso: NPSSO, ...IGDB_KEYS },
    psnPace: () => Promise.resolve(),
    igdbPace: () => Promise.resolve(),
    psnDailyRequests: DAILY_REQUESTS,
    now: () => clock,
    serverTimeZone: "UTC",
  });
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("the trophy list of a game", () => {
  it("loads after the import, with what the person earned, groups and rarity", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();

    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));
    expect(set).toMatchObject({ id: GOW, state: "ready", refreshing: false });
    expect(set?.groups.map(({ id, name }) => [id, name])).toEqual([
      ["default", null],
      ["001", "God of War Ragnarök: Valhalla"],
    ]);
    const [platinum, florist, brothers] = set?.groups[0]?.achievements ?? [];
    expect(platinum).toMatchObject({
      type: "platinum",
      name: "The Bear and the Wolf",
      earnedAt: null,
      rate: 7.8,
    });
    expect(florist).toMatchObject({
      hidden: true,
      name: "The Florist",
      earnedAt: "2026-10-18T13:19:28.000Z",
    });
    expect(brothers?.iconUrl).toMatch(/^\/api\/connections\/trophy-icon\/[0-9a-f]{32}$/u);
  });

  it("speaks the interface's language and falls back to English without a translation", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();

    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"), "ru");
    const names = set?.groups.flatMap(({ achievements }) => achievements.map(({ name }) => name));
    expect(names).toEqual([
      "[ru] The Bear and the Wolf",
      "[ru] The Florist",
      "Brothers",
      "[ru] Valhalla",
    ]);
    expect(set?.groups[1]?.name).toBe("[ru] God of War Ragnarök: Valhalla");
  });

  it("asks for a set's descriptions once for the server, then only for what each person has", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();
    // Two languages of trophies and of groups, and the person's own part.
    expect(calls(DEFINITION_CALLS)).toBe(2);
    expect(calls(GROUP_CALLS)).toBe(2);
    expect(calls(EARNED_CALLS)).toBe(1);

    const member = await server.createMember(cookie);
    await connect(member.cookie, "Atreus_88");
    await runJobs();

    expect(calls(DEFINITION_CALLS)).toBe(2);
    expect(calls(GROUP_CALLS)).toBe(2);
    expect(calls(EARNED_CALLS)).toBe(2);
    const [set] = await listOf(
      await gameIdOf(member.cookie, "God of War Ragnarök"),
      "en",
      member.cookie,
    );
    const earned = set?.groups.flatMap(({ achievements }) =>
      achievements.filter(({ earnedAt }) => earnedAt !== null),
    );
    expect(earned).toHaveLength(4);
  });

  it("asks again only for sets that changed since", async () => {
    const id = await connect(cookie, "Kratos_77");
    sony.games.push(game(2));
    await runJobs();
    expect(calls(EARNED_CALLS)).toBe(2);

    await syncNextDay(id);
    expect(calls(EARNED_CALLS)).toBe(2);

    sony.games[0] = { ...RAGNAROK, updatedAt: "2026-11-12T20:00:00Z" };
    sony.earned["1000000000000000001"] = { [GOW]: [0, 1, 2, 3] };
    await syncNextDay(id);
    expect(calls(EARNED_CALLS)).toBe(3);
    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));
    expect(set?.groups[0]?.achievements[0]?.earnedAt).not.toBeNull();
  });

  it("stays within the day's ceiling and loads the most recently played first", async () => {
    // Far more sets than one day's requests allow.
    sony.games = Array.from({ length: MANY }, (_, index) =>
      game(index + 10, {
        updatedAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
      }),
    );
    await connect(cookie, "Kratos_77");
    await runJobs();

    const today = server.db.select().from(providerUsage).all();
    expect(today.map(({ provider, date }) => [provider, date])).toEqual([["psn", "2026-11-11"]]);
    expect(today[0]?.requests).toBeLessThanOrEqual(DAILY_REQUESTS);
    expect(calls(SONY)).toBe(today[0]?.requests);

    const lists = server.db.select().from(achievementList).all();
    const ready = lists.filter(({ state }) => state === "ready").map(({ setId }) => setId);
    const waiting = lists.filter(({ state }) => state === "waiting").map(({ setId }) => setId);
    expect(ready.length).toBeGreaterThan(MANY / 4);
    expect(waiting.length).toBe(MANY - ready.length);
    // The newest set (index 49) loaded, the oldest (index 10) waits for the next night.
    expect(ready).toContain("NPWR00049_00");
    expect(waiting).toContain("NPWR00010_00");

    const waitingGame = await gameIdOf(cookie, "Game 10");
    expect((await listOf(waitingGame))[0]?.state).toBe("waiting");
  });

  it("goes on with the rest on the next night, and the sync itself is never held back", async () => {
    sony.games = Array.from({ length: MANY }, (_, index) => game(index + 10));
    const id = await connect(cookie, "Kratos_77");
    await runJobs();
    const before = server.db.select().from(achievementList).all();
    const readyBefore = before.filter(({ state }) => state === "ready").length;

    await syncNextDay(id);

    const after = server.db.select().from(achievementList).all();
    expect(after.filter(({ state }) => state === "ready").length).toBeGreaterThan(readyBefore);
    const days = server.db.select().from(providerUsage).all();
    expect(days.every(({ requests }) => requests <= DAILY_REQUESTS)).toBe(true);
  });

  it("loads a game's list as soon as its page asks, when the day's requests allow", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();
    // As if the list had never been loaded: the page asks for it.
    server.db.delete(achievementList).run();
    const gameId = await gameIdOf(cookie, "God of War Ragnarök");

    expect((await listOf(gameId))[0]).toMatchObject({ state: "loading", groups: [] });
    await runJobs();
    expect((await listOf(gameId))[0]?.state).toBe("ready");
  });

  it("puts the page's own list before the rest of a big first import", async () => {
    sony.games = Array.from({ length: MANY }, (_, index) =>
      game(index + 10, {
        updatedAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
      }),
    );
    await connect(cookie, "Kratos_77");
    // The import itself, up to where the lists wait in the queue.
    const importing = () =>
      server.db
        .select()
        .from(job)
        .where(
          and(
            inArray(job.type, ["library.sync", "library.match"]),
            inArray(job.status, ["queued", "running"]),
          ),
        )
        .all().length;
    while (importing() > 0) await server.jobs.runNext();

    // The oldest set, last in the night's order.
    const gameId = await gameIdOf(cookie, "Game 10");
    expect((await listOf(gameId))[0]?.state).toBe("loading");
    await server.jobs.runNext();
    expect((await listOf(gameId))[0]?.state).toBe("ready");
  });

  it("leaves a set known from before versions to its next sync", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();
    server.db.update(achievementSummary).set({ version: "" }).run();
    server.db.delete(achievementList).run();
    const gameId = await gameIdOf(cookie, "God of War Ragnarök");
    const before = calls(SONY);

    expect((await listOf(gameId))[0]?.state).toBe("waiting");
    const queued = server.db
      .select()
      .from(job)
      .where(and(eq(job.type, "library.achievements"), eq(job.status, "queued")))
      .all();
    expect(queued).toHaveLength(0);
    await runJobs();
    expect(calls(SONY)).toBe(before);
  });

  it("says the list waits for the night once the day's requests ran out", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();
    server.db.delete(achievementList).run();
    server.db
      .update(providerUsage)
      .set({ requests: DAILY_REQUESTS - 1 })
      .run();
    const gameId = await gameIdOf(cookie, "God of War Ragnarök");
    const before = calls(SONY);

    expect((await listOf(gameId))[0]?.state).toBe("waiting");
    await runJobs();
    expect(calls(SONY)).toBe(before);
  });

  it("shows a failure once Sony keeps refusing, and the page doesn't ask again", async () => {
    sony.failOn = "/npCommunicationIds/";
    await connect(cookie, "Kratos_77");
    for (let turn = 0; turn < 10; turn += 1) {
      clock = new Date(clock.getTime() + 60 * 60_000);
      await runJobs();
    }
    const gameId = await gameIdOf(cookie, "God of War Ragnarök");
    expect((await listOf(gameId))[0]?.state).toBe("failed");
    const before = calls(SONY);
    await listOf(gameId);
    await runJobs();
    expect(calls(SONY)).toBe(before);
  });

  it("counts a trophy Sony marks earned without a date as earned", async () => {
    sony.undated = [2];
    await connect(cookie, "Kratos_77");
    await runJobs();

    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));
    expect(set?.groups[0]?.achievements[2]).toMatchObject({ earned: true, earnedAt: null });
  });

  it("doesn't cut a retry's pause short while the page polls", async () => {
    sony.failOn = "/npCommunicationIds/";
    await connect(cookie, "Kratos_77");
    await runJobs();
    const gameId = await gameIdOf(cookie, "God of War Ragnarök");
    const failures = calls(DEFINITION_CALLS);

    // The page asks every few seconds while the job waits for its next attempt.
    for (let poll = 0; poll < 5; poll += 1) {
      expect((await listOf(gameId))[0]?.state).toBe("loading");
      await runJobs();
    }
    expect(calls(DEFINITION_CALLS)).toBe(failures);
  });

  it("keeps the loaded list after disconnecting and asks for nothing more", async () => {
    const id = await connect(cookie, "Kratos_77");
    await runJobs();
    await server.request("/api/connections/disconnect", { body: { id }, cookie });
    server.db.update(achievementList).set({ loadedUpdatedAt: "stale" }).run();
    const before = calls(SONY);

    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));
    await runJobs();
    expect(set?.state).toBe("ready");
    expect(calls(SONY)).toBe(before);
  });
});

describe("trophy icons", () => {
  it("serves a small WebP of a known trophy's icon from the server", async () => {
    await connect(cookie, "Kratos_77");
    await runJobs();
    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));
    const iconUrl = set?.groups[0]?.achievements[0]?.iconUrl ?? "";

    const response = await server.request(iconUrl, { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect([width, height]).toEqual([96, 96]);

    // Kept on disk: a second look fetches nothing.
    const downloads = calls(/psnobj/u);
    expect((await server.request(iconUrl, { cookie })).status).toBe(200);
    expect(calls(/psnobj/u)).toBe(downloads);
  });

  it("takes an icon Sony names `.png` but sends as JPEG", async () => {
    iconType = "image/jpeg";
    await connect(cookie, "Kratos_77");
    await runJobs();
    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));

    const response = await server.request(set?.groups[0]?.achievements[0]?.iconUrl ?? "", {
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
  });

  it("never fetches an icon from any host but Sony's file host", async () => {
    sony.oddIcon = "https://evil.example/icon.png";
    await connect(cookie, "Kratos_77");
    await runJobs();
    const [set] = await listOf(await gameIdOf(cookie, "God of War Ragnarök"));

    expect(set?.groups[0]?.achievements[2]?.iconUrl).toBeNull();
    expect(calls(/evil\.example/u)).toBe(0);
  });

  it("answers nothing for an unknown icon or without a session", async () => {
    expect(
      (await server.request(`/api/connections/trophy-icon/${"a".repeat(32)}`, { cookie })).status,
    ).toBe(404);
    expect((await server.request(`/api/connections/trophy-icon/${"a".repeat(32)}`)).status).toBe(
      401,
    );
  });
});
