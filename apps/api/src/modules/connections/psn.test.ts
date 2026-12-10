import { achievementSummary, connection, importItem, job, playtimeSnapshot } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const NPSSO = "npsso-token-0123456789-0123456789-0123456789-0123456789-0123";
const NEW_NPSSO = "npsso-token-renewed-0123456789-0123456789-0123456789-012345";
const ACCESS_TOKEN = "access-token-abc";
const IGDB_KEYS = { igdbClientId: "client", igdbClientSecret: "secret" };
const ACCOUNT_ID = "1000000000000000001";
const ONLINE_ID = "Kratos_77";
const AVATAR = "http://static-resource.np.community.playstation.net/avatar/WWS_A/A2000_l.png";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const REDIRECT = "com.scee.psxandroid.scecompcall://redirect";

interface PlayedTitle {
  titleId: string;
  name: string;
  concept: { id: number };
  playDuration: string;
  lastPlayedDateTime?: string;
}

interface TrophyTitle {
  npCommunicationId: string;
  trophyTitleName: string;
  trophyTitlePlatform: string;
  progress: number;
  earnedTrophies: { bronze: number; silver: number; gold: number; platinum: number };
  definedTrophies: { bronze: number; silver: number; gold: number; platinum: number };
}

const played = (
  titleId: string,
  conceptId: number,
  name: string,
  duration: string,
  lastPlayed?: string,
): PlayedTitle => ({
  titleId,
  name,
  concept: { id: conceptId },
  playDuration: duration,
  ...(lastPlayed ? { lastPlayedDateTime: lastPlayed } : {}),
});

const trophies = (
  setId: string,
  name: string,
  platform: string,
  earned: [number, number, number, number],
  defined: [number, number, number, number],
  progress: number,
): TrophyTitle => {
  const counts = ([bronze, silver, gold, platinum]: number[]) => ({
    bronze: bronze ?? 0,
    silver: silver ?? 0,
    gold: gold ?? 0,
    platinum: platinum ?? 0,
  });
  return {
    npCommunicationId: setId,
    trophyTitleName: name,
    trophyTitlePlatform: platform,
    progress,
    earnedTrophies: counts(earned),
    definedTrophies: counts(defined),
  };
};

// IGDB keeps the PlayStation Store concept ID as the link, source 36 (checked 2026-11-11).
const CATALOG = [
  { id: 19564, name: "Death Stranding", url: "https://www.igdb.com/games/death-stranding" },
  { id: 112875, name: "God of War Ragnarök", url: "https://www.igdb.com/games/gow-ragnarok" },
  { id: 2155, name: "Demon's Souls", url: "https://www.igdb.com/games/demons-souls" },
];
const PSN_LINKS: Record<string, number> = { "10000001": 19564, "10001850": 112875 };

interface Sony {
  npsso: string;
  profiles: Record<string, string>;
  played: PlayedTitle[];
  sets: TrophyTitle[];
  /** Which trophy sets Sony links to a title ID. */
  links: Record<string, string[]>;
  hidden: boolean;
  failure: number | undefined;
  /** Fails only the requests whose address has this in it. */
  failOn: string | undefined;
  /** What Sony sends a token it won't take to; `login_required` unless set. */
  signInError: string;
  /** How far the clock moves while Sony lists the games. */
  slowness: number;
}

let sony: Sony;
let clock: Date;
let server: TestServer;
let cookie: string;

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === "string" ? init.body : "";
}

function answerIgdb(url: string, query: string): Response {
  if (url.endsWith("/external_games")) {
    const source = /external_game_source = \((\d+)\)/u.exec(query)?.[1];
    const uids = [...query.matchAll(/"(\d+)"/gu)].map(([, uid]) => uid ?? "");
    return Response.json(
      source !== "36"
        ? []
        : uids.flatMap((uid) => {
            const linked = PSN_LINKS[uid];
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
    return Response.json(CATALOG.filter(({ name }) => name.toLowerCase() === term));
  }
  return Response.json([]);
}

function answerSony(url: URL, init: RequestInit | undefined): Response {
  if (sony.failure !== undefined && (sony.failOn === undefined || url.href.includes(sony.failOn))) {
    return new Response("busy", { status: sony.failure });
  }
  if (url.pathname.endsWith("/oauth/authorize")) {
    const cookieHeader = new Headers(init?.headers).get("cookie") ?? "";
    // What Sony answered on 2026-11-11: a good token is sent on with a code, a bad one is sent
    // to the sign-in page with `error=login_required`.
    const location =
      cookieHeader === `npsso=${sony.npsso}`
        ? `${REDIRECT}/?code=v3.code&cid=1`
        : `https://my.account.sony.com/sonyacct/signin/?error=${sony.signInError}&no_captcha=true`;
    return new Response(null, { status: 302, headers: { location } });
  }
  if (url.pathname.endsWith("/oauth/token")) {
    return Response.json({ access_token: ACCESS_TOKEN, expires_in: 3599 });
  }
  if (new Headers(init?.headers).get("authorization") !== `Bearer ${ACCESS_TOKEN}`) {
    return Response.json({ error: { code: 1 } }, { status: 401 });
  }
  const profile = /\/users\/([^/]+)\/profile2$/u.exec(url.pathname);
  if (profile) {
    const accountId = sony.profiles[decodeURIComponent(profile[1] ?? "")];
    if (accountId === undefined) {
      return Response.json(
        { error: { code: 2105356, message: "User not found" } },
        { status: 404 },
      );
    }
    return Response.json({
      profile: {
        onlineId: ONLINE_ID,
        accountId,
        avatarUrls: [{ size: "l", avatarUrl: AVATAR }],
      },
    });
  }
  if (url.pathname.endsWith("/titles/trophyTitles")) {
    const ids = (url.searchParams.get("npTitleIds") ?? "").split(",");
    if (ids.length > 5) return Response.json({ error: { code: 1 } }, { status: 400 });
    const titles = ids.map((npTitleId) => ({
      npTitleId,
      trophyTitles: (sony.links[npTitleId] ?? []).map((setId) => ({ npCommunicationId: setId })),
    }));
    return Response.json({ titles });
  }
  if (url.pathname.endsWith("/trophyTitles")) {
    if (sony.hidden) {
      return Response.json(
        { error: { code: 2240526, message: "Not permitted by access control" } },
        { status: 403 },
      );
    }
    return Response.json({ trophyTitles: sony.sets, totalItemCount: sony.sets.length });
  }
  if (url.pathname.endsWith("/titles")) {
    // A big library takes minutes to go through.
    clock = new Date(clock.getTime() + sony.slowness);
    if (sony.hidden) {
      return Response.json(
        { error: { code: 3241984, message: "The target user has hidden his or her games" } },
        { status: 403 },
      );
    }
    return Response.json({
      titles: sony.played,
      nextOffset: null,
      totalItemCount: sony.played.length,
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
  if (url.hostname === "static-resource.np.community.playstation.net") {
    return Promise.resolve(new Response(PNG, { headers: { "content-type": "image/png" } }));
  }
  return Promise.resolve(answerSony(url, init));
});

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const sonyCalls = (part: string) =>
  fetch.mock.calls.filter(([input]) => addressOf(input).includes(part)).length;

function start(environmentKeys: Record<string, string> = { psnNpsso: NPSSO, ...IGDB_KEYS }) {
  server = createTestServer({
    fetch,
    environmentKeys,
    psnPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
  });
}

async function runJobs() {
  for (let turn = 0; turn < 50; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

const connect = (profile: string) =>
  server.request("/api/connections/connect", { body: { provider: "psn", profile }, cookie });

interface Card {
  provider: string;
  available: boolean;
  connection: {
    id: string;
    status: string;
    displayName: string | null;
    avatarUrl: string | null;
    gameCount: number;
    syncedAt: string | null;
    nextSyncAt: string | null;
  } | null;
}

async function cards(): Promise<Card[]> {
  const response = await server.request("/api/connections", { cookie });
  return ((await response.json()) as { cards: Card[] }).cards;
}

async function psnCard(): Promise<Card> {
  const found = (await cards()).find(({ provider }) => provider === "psn");
  if (!found) throw new Error("No PlayStation card");
  return found;
}

async function connectionId(): Promise<string> {
  const live = (await psnCard()).connection;
  if (!live) throw new Error("Not connected");
  return live.id;
}

const sync = (id: string) => server.request("/api/connections/sync", { body: { id }, cookie });

const items = () => server.db.select().from(importItem).all();

async function entryOf(name: string) {
  const list = await server.request("/api/library?sort=name", { cookie });
  const found = ((await list.json()) as { items: { gameId: string; name: string }[] }).items.find(
    (item) => item.name === name,
  );
  if (!found) throw new Error(`${name} is not in the collection`);
  const response = await server.request(`/api/library/entry?gameId=${found.gameId}`, { cookie });
  return (await response.json()) as {
    playtime: {
      minutes: number;
      since: string | null;
      bySource: { provider: string; minutes: number }[];
    } | null;
    trophies: {
      name: string;
      platform: string;
      earned: number;
      total: number;
      progress: number;
      platinum: boolean;
    }[];
  };
}

beforeEach(async () => {
  clock = new Date("2026-11-11T12:00:00Z");
  sony = {
    npsso: NPSSO,
    profiles: { [ONLINE_ID]: ACCOUNT_ID },
    played: [
      played("CUSA00001_00", 10000001, "Death Stranding", "PT20H10M", "2026-11-10T20:00:00Z"),
      played("PPSA00001_00", 10000001, "Death Stranding", "PT10H5M30S", "2026-11-11T09:00:00Z"),
      played("PPSA08332_00", 10001850, "God of War Ragnarök\n", "PT38H40M11S"),
    ],
    sets: [
      trophies(
        "NPWR21859_00",
        "DEATH STRANDING DIRECTOR'S CUT",
        "PS5",
        [15, 6, 1, 1],
        [30, 15, 4, 1],
        46,
      ),
      trophies(
        "NPWR22392_00",
        "God of War Ragnarök",
        "PS5,PSPC",
        [13, 5, 0, 0],
        [27, 16, 4, 1],
        27,
      ),
      trophies("NPWR00500_00", "Demon's Souls", "PS3", [2, 0, 0, 0], [30, 10, 5, 1], 4),
    ],
    links: {
      PPSA00001_00: ["NPWR21859_00"],
      PPSA08332_00: ["NPWR22392_00"],
    },
    hidden: false,
    failure: undefined,
    failOn: undefined,
    signInError: "login_required",
    slowness: 0,
  };
  fetch.mockClear();
  start();
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("connecting PlayStation", () => {
  it("refuses text that can't be a PSN ID without asking Sony", async () => {
    const response = await connect("a b");

    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe("INVALID_PROFILE");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("brings PS4 and PS5 games with hours and older ones with trophies only", async () => {
    expect((await connect(ONLINE_ID)).status).toBe(200);
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({
      status: "ok",
      displayName: ONLINE_ID,
      gameCount: 3,
    });
    const rows = items();
    expect(rows.map(({ externalId, minutes }) => [externalId, minutes]).sort()).toEqual([
      ["concept:10000001", 1815],
      ["concept:10001850", 2320],
      ["trophy:NPWR00500_00", 0],
    ]);
    // The PS3 game has no hours, so there is no history of them either.
    const histories = server.db.select().from(playtimeSnapshot).all();
    expect(histories.map(({ externalId }) => externalId).sort()).toEqual([
      "concept:10000001",
      "concept:10001850",
    ]);
    // Each keeps when it was taken and the game's latest start, the later of its two editions.
    const deathStranding = histories.find(({ externalId }) => externalId === "concept:10000001");
    expect(deathStranding?.takenAt).toBeInstanceOf(Date);
    expect(deathStranding?.lastPlayedAt).toEqual(new Date("2026-11-11T09:00:00Z"));
  });

  it("matches by the concept IGDB links to PlayStation, and the rest by title", async () => {
    await connect(ONLINE_ID);
    await runJobs();

    const matchedBy = Object.fromEntries(
      items().map(({ externalId, matchedBy: by }) => [externalId, by]),
    );
    expect(matchedBy).toEqual({
      "concept:10000001": "psn_id",
      "concept:10001850": "psn_id",
      "trophy:NPWR00500_00": "title",
    });
  });

  it("puts a set with its game by title ID, though the names differ", async () => {
    await connect(ONLINE_ID);
    await runJobs();

    const entry = await entryOf("Death Stranding");
    expect(entry.trophies).toEqual([
      {
        provider: "psn",
        setId: "NPWR21859_00",
        name: "DEATH STRANDING DIRECTOR'S CUT",
        platform: "PS5",
        earned: 23,
        total: 50,
        progress: 46,
        platinum: true,
      },
    ]);
    expect(entry.playtime).toMatchObject({
      minutes: 1815,
      bySource: [{ provider: "psn", minutes: 1815 }],
    });
    expect(items().filter(({ name }) => name.toLowerCase().includes("death"))).toHaveLength(1);
  });

  it("shows a hidden profile as private, and imports once it's open again", async () => {
    sony.hidden = true;
    await connect(ONLINE_ID);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "private" });

    sony.hidden = false;
    const id = await connectionId();
    expect((await sync(id)).status).toBe(200);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "ok", gameCount: 3 });
  });

  it("shows an Online ID nobody has as not found", async () => {
    await connect("Nobody_here");
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "not_found" });
  });

  it("downloads the avatar from Sony's host and serves it as PNG", async () => {
    await connect(ONLINE_ID);
    await runJobs();

    const avatarUrl = (await psnCard()).connection?.avatarUrl;
    expect(avatarUrl).toMatch(/^\/api\/connections\/avatar\/.+\?v=[0-9a-f]{16}$/u);
    const response = await server.request(avatarUrl ?? "", { cookie });
    expect(response.headers.get("content-type")).toBe("image/png");
  });

  it("is unavailable without the admin's token", async () => {
    server.close();
    start({ ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());

    expect(await psnCard()).toMatchObject({ available: false, connection: null });
    const response = await connect(ONLINE_ID);
    expect(((await response.json()) as { code: string }).code).toBe("NO_KEY");
  });
});

describe("the daily limit", () => {
  it("refuses a second sync within a day, by hand and at night", async () => {
    await connect(ONLINE_ID);
    await runJobs();
    const id = await connectionId();
    expect((await psnCard()).connection?.nextSyncAt).toBe("2026-11-12T12:00:00.000Z");

    const refused = await sync(id);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { code: string }).code).toBe("TOO_SOON");

    fetch.mockClear();
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect(sonyCalls("playstation.com")).toBe(0);

    clock = new Date("2026-11-12T12:00:00Z");
    expect((await psnCard()).connection?.nextSyncAt).toBeNull();
    expect((await sync(id)).status).toBe(200);
  });

  it("syncs every night, though a run takes minutes", async () => {
    clock = new Date("2026-11-11T04:00:00Z");
    sony.slowness = 5 * 60_000;
    await connect(ONLINE_ID);
    await runJobs();
    expect((await psnCard()).connection?.syncedAt).toBe("2026-11-11T04:00:00.000Z");

    clock = new Date("2026-11-12T04:00:00Z");
    fetch.mockClear();
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();

    expect(sonyCalls("/gamelist/")).toBe(1);
  });

  it("syncs tonight though yesterday's turn in the queue came a few minutes later", async () => {
    clock = new Date("2026-11-11T04:03:00Z");
    await connect(ONLINE_ID);
    await runJobs();

    clock = new Date("2026-11-12T04:00:00Z");
    fetch.mockClear();
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();

    expect(sonyCalls("/gamelist/")).toBe(1);
  });

  it("doesn't spend the day when Sony fails halfway through", async () => {
    sony.failure = 500;
    sony.failOn = "npTitleIds";
    await connect(ONLINE_ID);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({
      status: "unavailable",
      syncedAt: null,
      nextSyncAt: null,
    });

    sony.failure = undefined;
    expect((await sync(await connectionId())).status).toBe(200);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "ok", gameCount: 3 });
  });

  it("doesn't spend the day on a sync Sony failed", async () => {
    sony.failure = 500;
    await connect(ONLINE_ID);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "unavailable", nextSyncAt: null });

    sony.failure = undefined;
    expect((await sync(await connectionId())).status).toBe(200);
  });

  it("asks which sets belong to a game only once", async () => {
    await connect(ONLINE_ID);
    await runJobs();
    expect(sonyCalls("/titles/trophyTitles")).toBe(1);

    clock = new Date("2026-11-12T13:00:00Z");
    fetch.mockClear();
    await sync(await connectionId());
    await runJobs();
    expect(sonyCalls("/titles/trophyTitles")).toBe(0);
    expect(server.db.select().from(achievementSummary).all()).toHaveLength(3);
  });

  it("asks about at most five games at a time", async () => {
    sony.played = Array.from({ length: 12 }, (_, index) =>
      played(
        `PPSA1${String(index).padStart(4, "0")}_00`,
        20000000 + index,
        `Game ${String(index)}`,
        "PT1H",
      ),
    );
    sony.sets = [];
    await connect(ONLINE_ID);
    await runJobs();

    expect(sonyCalls("/titles/trophyTitles")).toBe(3);
  });
});

describe("connecting again", () => {
  const disconnect = (id: string) =>
    server.request("/api/connections/disconnect", { body: { id }, cookie });

  it("doesn't get round the daily limit", async () => {
    await connect(ONLINE_ID);
    await runJobs();
    await disconnect(await connectionId());
    fetch.mockClear();

    await connect(ONLINE_ID);
    await runJobs();

    expect(sonyCalls("/titles")).toBe(0);
    expect((await psnCard()).connection).toMatchObject({
      status: "ok",
      gameCount: 3,
      nextSyncAt: "2026-11-12T12:00:00.000Z",
    });
    expect(server.db.select().from(connection).all()).toHaveLength(1);
  });

  it("shows Sony's failure on the account's row, not as an endless import", async () => {
    await connect(ONLINE_ID);
    await runJobs();
    await disconnect(await connectionId());
    clock = new Date("2026-11-12T13:00:00Z");
    sony.failure = 500;
    sony.failOn = "/gamelist/";

    await connect(ONLINE_ID);
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "unavailable" });
  });
});

describe("the admin's token", () => {
  it("marks every PlayStation connection when Sony refuses it, and Steam goes on", async () => {
    server.close();
    start({ psnNpsso: NPSSO, steamApiKey: "steam-key", ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());
    await connect(ONLINE_ID);
    await runJobs();
    // A day later the hour-long access token is long gone, so the server signs in again.
    sony.npsso = "another";
    clock = new Date("2026-11-12T13:00:00Z");

    server.jobs.enqueue("library.syncAll", {});
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "key_expired" });
    expect(items()).toHaveLength(3);
    const steamCard = (await cards()).find(({ provider }) => provider === "steam");
    expect(steamCard).toMatchObject({ available: true });
    const jobs = server.db.select().from(job).all();
    expect(jobs.some(({ lastError }) => lastError?.includes(NPSSO))).toBe(false);
    expect(await (await server.request("/api/connections", { cookie })).text()).not.toContain(
      NPSSO,
    );
  });

  it("clears the refusal once a new token is saved", async () => {
    server.close();
    start({ ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());
    sony.npsso = NPSSO;
    await server.request("/api/admin/keys/psn", { body: { npsso: NPSSO }, cookie });
    await connect(ONLINE_ID);
    await runJobs();

    sony.npsso = NEW_NPSSO;
    clock = new Date("2026-11-12T13:00:00Z");
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "key_expired" });

    const saved = await server.request("/api/admin/keys/psn", {
      body: { npsso: NEW_NPSSO },
      cookie,
    });
    expect(saved.status).toBe(200);
    // Synced again at once rather than at night.
    expect((await psnCard()).connection).toMatchObject({ status: "pending" });
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "ok" });
  });

  it("imports at once, after a new token, a connection that never got its first import", async () => {
    server.close();
    start({ ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());
    await server.request("/api/admin/keys/psn", { body: { npsso: NPSSO }, cookie });
    // Refused on the very first sync.
    sony.npsso = NEW_NPSSO;
    clock = new Date("2026-11-11T14:00:00Z");
    await connect(ONLINE_ID);
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "key_expired", gameCount: 0 });

    await server.request("/api/admin/keys/psn", { body: { npsso: NEW_NPSSO }, cookie });
    expect((await psnCard()).connection).toMatchObject({ status: "pending" });
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "ok", gameCount: 3 });
  });

  it("takes the same token back once Sony accepts it again", async () => {
    server.close();
    start({ ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());
    await server.request("/api/admin/keys/psn", { body: { npsso: NPSSO }, cookie });
    await connect(ONLINE_ID);
    await runJobs();
    sony.npsso = "for a while nothing";
    clock = new Date("2026-11-12T13:00:00Z");
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect((await psnCard()).connection).toMatchObject({ status: "key_expired" });

    sony.npsso = NPSSO;
    await server.request("/api/admin/keys/psn", { body: { npsso: NPSSO }, cookie });
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "ok" });
  });

  it("doesn't take Sony's other sign-in troubles for a refused token", async () => {
    await connect(ONLINE_ID);
    await runJobs();
    sony.npsso = "another";
    sony.signInError = "server_error";
    clock = new Date("2026-11-12T13:00:00Z");

    server.jobs.enqueue("library.syncAll", {});
    await runJobs();

    expect((await psnCard()).connection).toMatchObject({ status: "unavailable" });
  });

  it("is checked when saved, and a refused one isn't kept", async () => {
    server.close();
    start({ ...IGDB_KEYS });
    ({ cookie } = await server.createFirstAdmin());

    const bad = await server.request("/api/admin/keys/psn", { body: { npsso: "wrong" }, cookie });
    expect(((await bad.json()) as { code: string }).code).toBe("INVALID_KEY");

    const good = await server.request("/api/admin/keys/psn", { body: { npsso: NPSSO }, cookie });
    expect(await good.json()).toEqual({ verified: true });
    const keys = await server.request("/api/admin/keys", { cookie });
    expect(await keys.json()).toMatchObject({
      psn: "stored",
      psnToken: { expiresAt: "2027-01-10T12:00:00.000Z", refused: false },
    });
  });

  it("warns the admin from a week before the token runs out", async () => {
    const notices = async () =>
      (await (await server.request("/api/admin/notices", { cookie })).json()) as {
        psnToken: unknown;
      };
    // First seen now: the 60 days start here.
    expect(await notices()).toEqual({ psnToken: null, xboxSignIn: null });

    clock = new Date("2027-01-03T11:59:00Z");
    expect(await notices()).toEqual({ psnToken: null, xboxSignIn: null });
    clock = new Date("2027-01-03T12:00:00Z");
    expect(await notices()).toEqual({
      psnToken: { expiresAt: "2027-01-10T12:00:00.000Z", refused: false },
      xboxSignIn: null,
    });
  });

  it("keeps the warning from members", async () => {
    const member = await server.createMember(cookie);
    const response = await server.request("/api/admin/notices", { cookie: member.cookie });

    expect(response.status).toBe(403);
  });
});
