import { connection, importItem, job, playtimeChange, playtimeSnapshot } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const HOUR_MS = 3600_000;
const ACCOUNT = "ada-account";
const STEAM_ID = "76561197960435530";
const KEYS = {
  steamApiKey: "steam-key-0123456789",
  igdbClientId: "id",
  igdbClientSecret: "secret",
};

interface Owned {
  /** The name the library gives, often an internal one. */
  sandboxName: string;
  title: string;
  appName: string;
  namespace: string;
  catalogItemId: string;
  categories: string[];
  mainGameItem?: { id: string };
  acquisitionDate?: string;
}

const owned = (
  sandboxName: string,
  title: string,
  appName: string,
  namespace: string,
  catalogItemId: string,
  categories: string[] = ["public", "games", "applications"],
  mainGameItem?: { id: string },
): Owned => ({
  sandboxName,
  title,
  appName,
  namespace,
  catalogItemId,
  categories,
  ...(mainGameItem && { mainGameItem }),
});

// Shaped like Epic's answers, cut down to the fields the server reads.
const SURVIVORS = owned(
  "Live",
  "Vampire Survivors",
  "1136763135c0482cbbb4b2d45e978156",
  "a4e77bc04aa440a096962c14b63a41e8",
  "9cc0c39d76354bd79d78f405e09cdb51",
  ["games", "applications"],
);
const PREDECESSOR = owned(
  "Corn",
  "Predecessor",
  "97b084f37e344733ac82f493ac90753c",
  "85f0435aa88347d185dbcb147716609b",
  "2c05ab6afd314e83b5ecc79661365cdf",
);
const ETHAN_NAMESPACE = "f401d7e187e349138380d22e991b29ca";
const ETHAN_REDUX = owned(
  "The Vanishing of Ethan Carter",
  "The Vanishing of Ethan Carter Redux",
  "58a6b5e81c644fba8bab2e05137429d9",
  ETHAN_NAMESPACE,
  "78a7496bffbd48e1af50165fe830c3e7",
  ["games", "applications"],
);
const ETHAN = owned(
  "The Vanishing of Ethan Carter",
  "The Vanishing of Ethan Carter",
  "9447b19ffb6a47e1a654b75178779a28",
  ETHAN_NAMESPACE,
  "3c78aafd710548659283d761315676ab",
  ["games", "applications"],
);
// Its offers are all gone from the store.
const GTA = owned(
  "Grand Theft Auto V",
  "Grand Theft Auto V",
  "9d2d0eb64d5c44529cece33fe2a46482",
  "0584d2013f0149a791e7b9bad0eec102",
  "6e563a2c0f5f46e3b4e88b5f4ed50cca",
);
const AZTECS = owned(
  "Sid Meier's Civilization VI",
  "Civilization VI : Aztec DLC",
  "KingletAztec",
  "cd14dcaa4f3443f19f7169a980559c62",
  "cd9e44a9d1b14b8d84923bb985bc1636",
  ["addons"],
  { id: "civ" },
);
const STRANDING_NAMESPACE = "f4a904fcef2447439c35c4e6457f3027";
const WALLPAPERS = owned(
  "Death Stranding",
  "Death Stranding Content",
  "5bf67f3153364181b54cb9e40ca7fa82",
  STRANDING_NAMESPACE,
  "678578f8abe84265b0d5f81c1997c6da",
  ["public", "digitalextras", "games", "applications"],
);
const SOUNDTRACK = owned(
  "Death Stranding",
  "DEATH STRANDING DIGITAL SOUNDTRACK",
  "84067e3ec8f149b2bbf2342d7a136065",
  STRANDING_NAMESPACE,
  "c7bad4fcef1e4188b36732ed4bdf8103",
  ["public", "games", "applications"],
  { id: "stranding" },
);
const LIBRARY = [SURVIVORS, PREDECESSOR, ETHAN_REDUX, ETHAN, GTA, AZTECS, WALLPAPERS, SOUNDTRACK];

const BASE = ["games", "games/edition", "games/edition/base", "applications"];
const OFFERS: Record<string, { id: string; categories: string[] }[]> = {
  [SURVIVORS.namespace]: [
    { id: "vampire-addon", categories: ["addons", "addons/durable"] },
    { id: "9b6d6cc0e10a42a3a0aa4fe02f5dbee5", categories: BASE },
  ],
  [PREDECESSOR.namespace]: [{ id: "a19138c05ca642d2a7fd73dcbadea7da", categories: BASE }],
  [ETHAN_NAMESPACE]: [{ id: "bdea68145b61462f9cd17068e835aadf", categories: BASE }],
};
const IGDB_GAMES = [
  { id: 1, name: "Vampire Survivors", url: "https://www.igdb.com/games/vampire-survivors" },
  { id: 2, name: "The Vanishing of Ethan Carter", url: "https://www.igdb.com/games/ethan" },
  { id: 3, name: "Grand Theft Auto V", url: "https://www.igdb.com/games/gta-v" },
];
// Predecessor's offer isn't there, nor is a game of its name.
const IGDB_LINKS: Record<string, number> = {
  "9b6d6cc0e10a42a3a0aa4fe02f5dbee5": 1,
  bdea68145b61462f9cd17068e835aadf: 2,
};

let clock: Date;
let server: TestServer;
let cookie: string;
let library: Owned[];
let seconds: Record<string, number>;
/** Answers a request in place of Epic, when it gives an answer. */
let trouble: ((url: URL) => Response | undefined | Promise<Response | undefined>) | undefined;
let requests: URL[];
let issued: number;
let steamMinutes: number;

const withCategories = (paths: string[]) => paths.map((path) => ({ path }));

async function answerEpic(url: URL, init: RequestInit | undefined): Promise<Response> {
  requests.push(url);
  const answer = await trouble?.(url);
  if (answer) return answer;
  if (url.pathname.endsWith("/oauth/token")) {
    issued += 1;
    return Response.json({
      access_token: `access-${String(issued)}`,
      expires_in: 129_600,
      refresh_token: `refresh-${String(issued)}`,
      account_id: ACCOUNT,
      displayName: "QuietComet",
    });
  }
  if (new Headers(init?.headers).get("authorization") !== `Bearer access-${String(issued)}`) {
    return new Response(null, { status: 401 });
  }
  if (url.pathname.endsWith(`/playtime/account/${ACCOUNT}/all`)) {
    return Response.json(
      Object.entries(seconds).map(([artifactId, totalTime]) => ({
        accountId: ACCOUNT,
        artifactId,
        totalTime,
      })),
    );
  }
  if (url.pathname.endsWith("/library/api/public/items")) {
    // Two pages, as a library of over a hundred records comes.
    const second = url.searchParams.get("cursor") === "page-2";
    const page = second ? library.slice(3) : library.slice(0, 3);
    return Response.json({
      responseMetadata: second ? {} : { nextCursor: "page-2" },
      records: page.map(({ appName, namespace, catalogItemId, sandboxName, acquisitionDate }) => ({
        appName,
        namespace,
        catalogItemId,
        sandboxName,
        recordType: "APPLICATION",
        acquisitionDate: acquisitionDate ?? "2024-05-01T10:00:00.000Z",
      })),
    });
  }
  const [, namespace = "", kind] = /\/namespace\/([^/]+)\/(.+)$/u.exec(url.pathname) ?? [];
  if (kind === "bulk/items") {
    const ids = url.searchParams.getAll("id");
    return Response.json(
      Object.fromEntries(
        LIBRARY.filter(
          (item) => item.namespace === namespace && ids.includes(item.catalogItemId),
        ).map(({ catalogItemId, title, categories, mainGameItem }) => [
          catalogItemId,
          { id: catalogItemId, title, categories: withCategories(categories), mainGameItem },
        ]),
      ),
    );
  }
  if (kind === "offers") {
    const offers = OFFERS[namespace] ?? [];
    return Response.json({
      elements: offers.map(({ id, categories }) => ({
        id,
        categories: withCategories(categories),
      })),
      paging: { start: 0, count: 200, total: offers.length },
    });
  }
  return new Response(null, { status: 404 });
}

function answerIgdb(url: URL, query: string): Response {
  if (url.pathname.endsWith("/external_games")) {
    if (!query.includes("external_game_source = (26)")) return Response.json([]);
    const uids = [...query.matchAll(/"([0-9a-f]{32})"/gu)].map(([, uid]) => uid ?? "");
    return Response.json(
      uids.flatMap((uid) => {
        const linked = IGDB_LINKS[uid];
        return linked === undefined ? [] : [{ id: 100 + linked, game: linked, uid }];
      }),
    );
  }
  const ids = /where id = \(([\d,]+)\)/u.exec(query)?.[1]?.split(",").map(Number);
  if (ids) return Response.json(IGDB_GAMES.filter(({ id }) => ids.includes(id)));
  const term = /search "([^"]+)"/u.exec(query)?.[1]?.toLowerCase();
  return Response.json(IGDB_GAMES.filter(({ name }) => name.toLowerCase() === term));
}

const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname.endsWith("epicgames.com")) return answerEpic(url, init);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") {
    return Promise.resolve(answerIgdb(url, typeof init?.body === "string" ? init.body : ""));
  }
  if (url.pathname.includes("GetPlayerSummaries")) {
    return Promise.resolve(
      Response.json({ response: { players: [{ steamid: STEAM_ID, personaname: "Ada" }] } }),
    );
  }
  if (url.pathname.includes("GetOwnedGames")) {
    const games = [{ appid: 1794680, name: "Vampire Survivors", playtime_forever: steamMinutes }];
    return Promise.resolve(Response.json({ response: { game_count: 1, games } }));
  }
  return Promise.resolve(new Response(null, { status: 404 }));
});

const noWait = () => Promise.resolve();

function start(environmentKeys: Record<string, string> = KEYS) {
  return createTestServer({
    fetch,
    environmentKeys,
    epicPace: noWait,
    steamPace: noWait,
    igdbPace: noWait,
    now: () => clock,
    serverTimeZone: "UTC",
  });
}

async function runJobs(on = server) {
  for (let turn = 0; turn < 100; turn += 1) {
    if (!(await on.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

/** Goes past every pause between a failing job's attempts. */
async function runOutOfAttempts() {
  for (let hour = 0; hour < 12; hour += 1) {
    clock = new Date(clock.getTime() + HOUR_MS);
    await runJobs();
  }
}

const signIn = () =>
  server.request("/api/connections/connect-epic", { body: { text: "a".repeat(32) }, cookie });

async function firstImport() {
  expect((await signIn()).status).toBe(200);
  await runJobs();
}

/** The sync of the night after the last one, 04:00 on the server's clock. */
async function nextNight() {
  clock = new Date(Math.ceil((clock.getTime() + 20 * HOUR_MS) / (24 * HOUR_MS)) * 24 * HOUR_MS);
  clock = new Date(clock.getTime() + 4 * HOUR_MS);
  requests = [];
  server.jobs.enqueue("library.syncAll", {});
  await runJobs();
}

async function read<T>(target: string, on = server, as = cookie): Promise<T> {
  const response = await on.request(target, { cookie: as });
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

interface Card {
  provider: string;
  connection: {
    id: string;
    status: string;
    gameCount: number;
    unmatchedCount: number;
    nextSyncAt: string | null;
    progress: { done: number; total: number } | null;
  } | null;
}

async function card() {
  const { cards } = await read<{ cards: Card[] }>("/api/connections");
  const found = cards.find(({ provider }) => provider === "epic")?.connection;
  if (!found) throw new Error("Epic Games is not connected");
  return found;
}

const names = async () =>
  (await read<{ items: { name: string }[] }>("/api/library?sort=name")).items.map(
    ({ name }) => name,
  );

async function gameIdOf(name: string): Promise<string> {
  const { items } = await read<{ items: { gameId: string; name: string }[] }>(
    "/api/library?sort=name",
  );
  const found = items.find((item) => item.name === name);
  if (!found) throw new Error(`${name} is not in the collection`);
  return found.gameId;
}

const playtimeOf = async (name: string) =>
  (
    await read<{ playtime: { minutes: number; bySource: unknown[] } | null }>(
      `/api/library/entry?gameId=${await gameIdOf(name)}`,
    )
  ).playtime;

const recent = async () =>
  (await read<{ games: { name: string }[] }>("/api/connections/recently-played")).games.map(
    ({ name }) => name,
  );

const items = () => server.db.select().from(importItem).all();
const itemOf = ({ appName }: Owned) => items().find(({ externalId }) => externalId === appName);
const asked = (part: string) => requests.filter(({ pathname }) => pathname.includes(part)).length;
const jobOf = (type: string) =>
  server.db
    .select()
    .from(job)
    .all()
    .findLast((row) => row.type === type);

beforeEach(async () => {
  clock = new Date("2027-01-01T12:00:00Z");
  library = LIBRARY;
  seconds = { [SURVIVORS.appName]: 43_259, [ETHAN_REDUX.appName]: 11_345 };
  trouble = undefined;
  requests = [];
  issued = 0;
  steamMinutes = 1860;
  fetch.mockClear();
  server = start();
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("importing an Epic Games library", () => {
  it("brings every game, started or not, under its real name, and leaves the add-ons out", async () => {
    await firstImport();

    expect(await names()).toEqual([
      "Grand Theft Auto V",
      "The Vanishing of Ethan Carter",
      "Vampire Survivors",
    ]);
    const { id, ...state } = await card();
    expect(state).toMatchObject({ status: "ok", gameCount: 3, unmatchedCount: 1, progress: null });
    const unmatched = await read<{ items: { name: string }[] }>(
      `/api/connections/items?connectionId=${id}&state=unmatched`,
    );
    expect(unmatched.items.map(({ name }) => name)).toEqual(["Predecessor"]);
    for (const extra of [AZTECS, WALLPAPERS, SOUNDTRACK]) {
      expect(itemOf(extra)).toMatchObject({ state: "skipped", gameId: null });
    }
  });

  it("matches by the offer of the base game, and by title when nothing is on sale", async () => {
    await firstImport();

    expect(itemOf(SURVIVORS)).toMatchObject({
      matchedBy: "epic_id",
      storeId: "9b6d6cc0e10a42a3a0aa4fe02f5dbee5",
    });
    expect(itemOf(GTA)).toMatchObject({ matchedBy: "title", storeId: null });
  });

  it("matches without IGDB a game the server already knows by its offer", async () => {
    await firstImport();
    const member = await server.createMember(cookie);
    fetch.mockClear();
    library = [SURVIVORS];
    await server.request("/api/connections/connect-epic", {
      body: { text: "b".repeat(32) },
      cookie: member.cookie,
    });
    await runJobs();

    const list = await read<{ items: { name: string }[] }>("/api/library", server, member.cookie);
    expect(list.items.map(({ name }) => name)).toEqual(["Vampire Survivors"]);
    const igdb = fetch.mock.calls.filter(([input]) => JSON.stringify(input).includes("igdb.com"));
    expect(igdb).toEqual([]);
  });

  it("adds up two entries of one game, asking for their offer once", async () => {
    seconds[ETHAN.appName] = 600;
    await firstImport();

    expect(itemOf(ETHAN)?.gameId).toBe(itemOf(ETHAN_REDUX)?.gameId);
    expect((await playtimeOf("The Vanishing of Ethan Carter"))?.minutes).toBe(189 + 10);
    expect(asked(`${ETHAN_NAMESPACE}/offers`)).toBe(1);
  });

  it("shows hours from Steam and Epic by service", async () => {
    await firstImport();
    await server.request("/api/connections/connect", {
      body: { provider: "steam", profile: STEAM_ID },
      cookie,
    });
    await runJobs();

    const playtime = await playtimeOf("Vampire Survivors");
    expect(playtime?.minutes).toBe(1860 + 720);
    expect(playtime?.bySource).toEqual([
      { provider: "steam", minutes: 1860 },
      { provider: "epic", minutes: 720 },
    ]);
  });

  it("keeps no snapshot of a game never started", async () => {
    await firstImport();

    const kept = server.db.select().from(playtimeSnapshot).all();
    expect(kept.map(({ externalId }) => externalId).sort()).toEqual(
      [SURVIVORS.appName, ETHAN_REDUX.appName].sort(),
    );
  });

  it("goes on from where a failure stopped it, without asking for the same games again", async () => {
    trouble = (url) =>
      url.pathname.includes(GTA.namespace) ? new Response(null, { status: 503 }) : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    log.mockRestore();
    expect((await card()).status).toBe("unavailable");

    trouble = undefined;
    requests = [];
    clock = new Date(clock.getTime() + HOUR_MS);
    await runJobs();

    expect((await card()).status).toBe("ok");
    expect(asked(`${SURVIVORS.namespace}/bulk/items`)).toBe(0);
    expect(asked(`${GTA.namespace}/bulk/items`)).toBe(1);
    // Still the first import, whatever the attempt: there was nothing to compare the hours with.
    expect(await recent()).toEqual([]);
  });

  it("matches by title a game whose offers Epic refuses to show", async () => {
    trouble = (url) =>
      url.pathname.includes(`${SURVIVORS.namespace}/offers`)
        ? Response.json({ errorCode: "errors.com.epicgames.catalog.forbidden" }, { status: 403 })
        : undefined;
    await firstImport();

    expect(itemOf(SURVIVORS)).toMatchObject({ state: "matched", matchedBy: "title" });
  });

  it.each(["/offers", "/bulk/items"])(
    "brings the other games when Epic keeps failing at %s of one",
    async (part) => {
      trouble = (url) =>
        url.pathname.includes(GTA.namespace) && url.pathname.endsWith(part)
          ? new Response(null, { status: 500 })
          : undefined;
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await firstImport();
      await runOutOfAttempts();
      log.mockRestore();

      expect((await card()).status).toBe("ok");
      expect(await names()).toEqual(["The Vanishing of Ethan Carter", "Vampire Survivors"]);

      trouble = undefined;
      await nextNight();
      await nextNight();
      expect(await names()).toContain("Grand Theft Auto V");
    },
  );

  const down = () => new Response(null, { status: 503 });
  it.each([
    ["a whole library", LIBRARY, down],
    ["a single game", [SURVIVORS], down],
    ["a game and an add-on it did tell of", [AZTECS, SURVIVORS], down],
    ["a library it tells nothing of", LIBRARY, () => Response.json({})],
  ])("doesn't pass off %s as empty while the catalog is down", async (_, games, answer) => {
    library = games;
    trouble = (url) =>
      url.pathname.endsWith("/bulk/items") && !url.pathname.includes(AZTECS.namespace)
        ? answer()
        : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    await runOutOfAttempts();
    log.mockRestore();

    expect(jobOf("library.sync")?.status).toBe("failed");
    expect(await card()).toMatchObject({ status: "unavailable", nextSyncAt: null });

    trouble = undefined;
    await nextNight();
    expect(await names()).toContain("Vampire Survivors");
    expect(server.db.select().from(playtimeChange).all()).toEqual([]);
  });

  it.each(["/bulk/items", "/offers"])(
    "keeps the hours coming when Epic always fails at %s of three games",
    async (part) => {
      const broken = [PREDECESSOR, GTA, ETHAN];
      trouble = (url) =>
        url.pathname.endsWith(part) &&
        broken.some(({ namespace }) => url.pathname.includes(namespace))
          ? new Response(null, { status: 500 })
          : undefined;
      library = [...broken, AZTECS, WALLPAPERS, SOUNDTRACK, SURVIVORS];
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await firstImport();
      await runOutOfAttempts();
      seconds[SURVIVORS.appName] = 43_259 + 3600;
      await nextNight();
      await runOutOfAttempts();
      log.mockRestore();

      expect((await card()).status).toBe("ok");
      expect((await playtimeOf("Vampire Survivors"))?.minutes).toBe(780);
    },
  );

  it("gives up when the catalog goes down halfway, and then asks only about the rest", async () => {
    trouble = (url) =>
      url.pathname.endsWith("/bulk/items") && !url.pathname.includes(SURVIVORS.namespace)
        ? down()
        : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    await runOutOfAttempts();
    log.mockRestore();
    expect((await card()).status).toBe("unavailable");

    trouble = undefined;
    await nextNight();
    expect(asked(`${SURVIVORS.namespace}/bulk/items`)).toBe(0);
    expect(await names()).toHaveLength(3);
  });

  it("doesn't take half a library for a whole one", async () => {
    trouble = (url) =>
      url.searchParams.has("cursor") ? Response.json({ error: "busy" }) : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    log.mockRestore();

    expect((await card()).status).toBe("unavailable");
    expect(items()).toEqual([]);
  });

  it("writes nothing more once the person disconnects", async () => {
    await signIn();
    const { id } = await card();
    trouble = async (url) => {
      if (!url.pathname.endsWith("/bulk/items")) return undefined;
      await server.request("/api/connections/disconnect", { body: { id }, cookie });
      return undefined;
    };
    await runJobs();

    expect(server.db.select().from(connection).get()).toMatchObject({
      status: "disconnected",
      credentials: null,
    });
    expect(items()).toEqual([]);
    expect(asked("/bulk/items")).toBe(1);
  });
});

describe("syncing Epic Games again", () => {
  it("makes four requests and no duplicates when there is nothing new", async () => {
    await firstImport();
    const before = items();
    await nextNight();

    expect(requests.map(({ pathname }) => pathname.split("/").at(-1))).toEqual([
      "token",
      "items",
      "items",
      "all",
    ]);
    expect(items()).toEqual(before);
  });

  it("asks the catalog only about a new game", async () => {
    library = LIBRARY.filter((item) => item !== SURVIVORS);
    await firstImport();
    library = LIBRARY;
    await nextNight();

    expect(asked("/bulk/items")).toBe(1);
    expect(asked("/offers")).toBe(1);
    expect(await names()).toContain("Vampire Survivors");
  });

  it("counts the first hours of someone who had never played anything", async () => {
    seconds = {};
    await firstImport();
    seconds = { [SURVIVORS.appName]: 7200 };
    await nextNight();

    const play = server.db.select().from(playtimeChange).all();
    expect(play).toMatchObject([{ externalId: SURVIVORS.appName, minutes: 120 }]);
    const { days } = await read<{ days: { date: string; minutes: number }[] }>("/api/diary/strip");
    expect(days.filter(({ minutes }) => minutes > 0)).toMatchObject([
      { date: "2027-01-02", minutes: 120 },
    ]);
  });

  it("counts the first hours of a game still waiting for a match", async () => {
    seconds = {};
    trouble = (url) =>
      url.pathname.includes(`${SURVIVORS.namespace}/offers`)
        ? new Response(null, { status: 500 })
        : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    await runOutOfAttempts();
    log.mockRestore();
    expect(itemOf(SURVIVORS)?.state).toBe("pending");

    trouble = undefined;
    seconds = { [SURVIVORS.appName]: 3600 };
    await nextNight();
    await nextNight();
    expect(server.db.select().from(playtimeChange).all()).toMatchObject([
      { externalId: SURVIVORS.appName, minutes: 60 },
    ]);
    expect(await recent()).toEqual(["Vampire Survivors"]);
  });

  it("counts the hours of a game got since the last sync", async () => {
    library = LIBRARY.filter((item) => item !== PREDECESSOR);
    await firstImport();
    library = [...library, { ...PREDECESSOR, acquisitionDate: "2027-01-01T18:00:00.000Z" }];
    seconds[PREDECESSOR.appName] = 3600;
    await nextNight();

    expect(server.db.select().from(playtimeChange).all()).toMatchObject([
      { externalId: PREDECESSOR.appName, minutes: 60 },
    ]);
  });

  it("doesn't take the old hours of a game the catalog missed for a night's play", async () => {
    trouble = (url) =>
      url.pathname.includes(`${SURVIVORS.namespace}/bulk`) ? Response.json({}) : undefined;
    await firstImport();
    expect(itemOf(SURVIVORS)).toBeUndefined();
    // The game comes this time, but the sync is cut short before its hours and runs again.
    trouble = (url) =>
      url.pathname.includes("/playtime/") ? new Response(null, { status: 503 }) : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await nextNight();
    log.mockRestore();
    expect(itemOf(SURVIVORS)).toBeUndefined();
    trouble = undefined;
    clock = new Date(clock.getTime() + HOUR_MS);
    await runJobs();

    expect((await playtimeOf("Vampire Survivors"))?.minutes).toBe(720);
    expect(server.db.select().from(playtimeChange).all()).toEqual([]);
    expect(await recent()).toEqual([]);
  });

  it("keeps a game that left the library, with its hours", async () => {
    await firstImport();
    library = LIBRARY.filter((item) => item !== SURVIVORS);
    seconds = {};
    await nextNight();

    expect((await playtimeOf("Vampire Survivors"))?.minutes).toBe(720);
  });

  it("doesn't bring back a game taken out of the collection", async () => {
    await firstImport();
    await server.request("/api/library/remove", {
      body: { gameId: await gameIdOf("Vampire Survivors") },
      cookie,
    });
    await nextNight();

    expect(await names()).not.toContain("Vampire Survivors");
  });

  it("takes more hours for a recent launch, but not the hours of the first import", async () => {
    await firstImport();
    expect(await recent()).toEqual([]);
    expect(itemOf(SURVIVORS)?.lastPlayedAt).toBeNull();

    seconds[SURVIVORS.appName] = 43_259 + 5400;
    await nextNight();
    expect(await recent()).toEqual(["Vampire Survivors"]);
    const noticed = clock;

    await nextNight();
    expect(itemOf(SURVIVORS)?.lastPlayedAt).toEqual(noticed);
  });

  it("puts the hours a night's sync finds on the evening before it", async () => {
    await firstImport();
    seconds[SURVIVORS.appName] = 43_259 + 5400;
    // Never started before, so there were no hours of it to keep.
    seconds[GTA.appName] = 3600;
    await nextNight();
    await nextNight();

    expect(clock).toEqual(new Date("2027-01-04T04:00:00Z"));
    const play = server.db.select().from(playtimeChange).all();
    expect(play.map(({ externalId, minutes }) => [externalId, minutes]).sort()).toEqual(
      [
        [SURVIVORS.appName, 90],
        [GTA.appName, 60],
      ].sort(),
    );
    const { days } = await read<{ days: { date: string; minutes: number }[] }>("/api/diary/strip");
    expect(days.filter(({ minutes }) => minutes > 0)).toEqual([
      expect.objectContaining({ date: "2027-01-02", minutes: 150 }),
    ]);
  });
});

describe("Epic's limits", () => {
  it("syncs once a day, by the button and at night", async () => {
    await firstImport();
    const { id, nextSyncAt } = await card();
    expect(nextSyncAt).toBe("2027-01-02T12:00:00.000Z");
    requests = [];

    clock = new Date(clock.getTime() + HOUR_MS);
    const tooSoon = await server.request("/api/connections/sync", { body: { id }, cookie });
    expect(tooSoon.status).toBe(429);
    clock = new Date("2027-01-02T04:00:00Z");
    server.jobs.enqueue("library.syncAll", {});
    await runJobs();
    expect(requests).toEqual([]);
  });

  it.each([
    ["library.sync", "/playtime/", "unavailable"],
    ["library.match", "/offers", "syncing"],
  ])("puts %s off for as long as Epic asks", async (type, part, status) => {
    trouble = (url) =>
      url.pathname.includes(part)
        ? new Response(null, { status: 429, headers: { "Retry-After": "120" } })
        : undefined;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await firstImport();
    log.mockRestore();

    expect(jobOf(type)).toMatchObject({
      status: "queued",
      runAt: new Date("2027-01-01T12:02:00.000Z"),
    });
    expect((await card()).status).toBe(status);

    trouble = undefined;
    clock = new Date(clock.getTime() + 120_000);
    await runJobs();
    expect((await card()).status).toBe("ok");
    expect(await names()).toContain("Vampire Survivors");
  });
});

describe("moving Epic's games to another server", () => {
  it("keeps the hours and goes on after a new sign-in", async () => {
    await firstImport();
    const file = await (await server.request("/api/data/export.json", { cookie })).text();

    const other = start();
    try {
      const admin = await other.createFirstAdmin();
      const form = new FormData();
      form.set("file", new File([file], "export.json", { type: "application/json" }));
      const sent = await other.app.request("http://mainquest.test/api/data/import", {
        method: "POST",
        headers: { cookie: admin.cookie },
        body: form,
      });
      expect(sent.status).toBe(202);
      await runJobs(other);

      const list = await read<{ items: { name: string; minutes: number | null }[] }>(
        "/api/library?sort=name",
        other,
        admin.cookie,
      );
      expect(list.items.find(({ name }) => name === "Vampire Survivors")?.minutes).toBe(720);

      // A day later, so that the new sign-in syncs at once, with nothing asked about again.
      clock = new Date(clock.getTime() + 25 * HOUR_MS);
      requests = [];
      await other.request("/api/connections/connect-epic", {
        body: { text: "c".repeat(32) },
        cookie: admin.cookie,
      });
      await runJobs(other);
      expect(asked("/bulk/items")).toBe(0);
      expect(other.db.select().from(importItem).all()).toHaveLength(LIBRARY.length);
    } finally {
      other.close();
    }
  });
});
