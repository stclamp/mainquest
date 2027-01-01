import { randomUUIDv7 } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync, crc32 } from "node:zlib";
import {
  backupDirOf,
  connection,
  game,
  gameExternalId,
  job,
  openSqlite,
  playtimeSnapshot,
} from "@mainquest/db";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "../../app.js";
import { createTestServer, TEST_URL } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const STEAM_KEY = "steam-key-0123456789";
const KEYS = { steamApiKey: STEAM_KEY, igdbClientId: "client", igdbClientSecret: "secret" };
const STEAM_ID = "76561197960435530";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

interface IgdbRaw {
  id: number;
  name: string;
  url: string;
  cover?: { image_id: string };
}

const igdbGame = (id: number, name: string, cover?: string): IgdbRaw => ({
  id,
  name,
  url: `https://www.igdb.com/games/${String(id)}`,
  ...(cover ? { cover: { image_id: cover } } : {}),
});

// Shaped like IGDB's real answers of 2026-11-10, cut down to the fields the server reads.
let catalog: IgdbRaw[];
const STEAM_LINKS: Record<string, number> = { "620": 72, "1145360": 113112 };
let owned: { appid: number; name: string; playtime_forever: number; rtime_last_played?: number }[];
let igdbDown: boolean;
let clock: Date;

const bodyOf = (init: RequestInit | undefined) => (typeof init?.body === "string" ? init.body : "");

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
    return Response.json(catalog.filter(({ id }) => wanted.has(id)));
  }
  const search = /search "([^"]+)"/u.exec(query);
  if (search) {
    const term = (search[1] ?? "").toLowerCase();
    return Response.json(catalog.filter(({ name }) => name.toLowerCase().includes(term)));
  }
  return Response.json([]);
}

const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
  const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "id.twitch.tv") {
    return Promise.resolve(Response.json({ access_token: "token", expires_in: 5_000_000 }));
  }
  if (url.hostname === "api.igdb.com") return Promise.resolve(answerIgdb(url.href, bodyOf(init)));
  if (url.hostname === "images.igdb.com") {
    return Promise.resolve(new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1])));
  }
  const steamId = url.searchParams.get("steamid") ?? url.searchParams.get("steamids") ?? "";
  if (url.pathname.includes("GetPlayerSummaries")) {
    return Promise.resolve(
      Response.json({ response: { players: [{ steamid: steamId, personaname: "Ada" }] } }),
    );
  }
  if (url.pathname.includes("GetOwnedGames")) {
    return Promise.resolve(Response.json({ response: { game_count: owned.length, games: owned } }));
  }
  if (url.pathname.includes("GetTopAchievementsForGames")) {
    return Promise.resolve(Response.json({ response: { games: [] } }));
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
});

const servers: TestServer[] = [];

function start(environmentKeys: Record<string, string> = KEYS) {
  const server = createTestServer({
    fetch,
    environmentKeys,
    steamPace: () => Promise.resolve(),
    igdbPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
  });
  servers.push(server);
  return server;
}

function reset() {
  catalog = [
    igdbGame(72, "Portal 2", "co72"),
    igdbGame(113112, "Hades", "co113112"),
    igdbGame(17000, "Celeste"),
  ];
  owned = [
    { appid: 620, name: "Portal 2", playtime_forever: 120 },
    { appid: 1145360, name: "Hades", playtime_forever: 300 },
  ];
  igdbDown = false;
  clock = new Date("2026-03-10T12:00:00Z");
  fetch.mockClear();
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function runJobs(server: TestServer) {
  for (let turn = 0; turn < 100; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

async function admin(server: TestServer) {
  const { cookie } = await server.createFirstAdmin();
  const state = await server.request("/api/auth/state", { cookie });
  const userId = ((await state.json()) as { user: { id: string } }).user.id;
  return { cookie, userId };
}

async function json<T>(response: Response | Promise<Response>): Promise<T> {
  return (await (await response).json()) as T;
}

function gameIdOf(server: TestServer, igdbId: string): string {
  const row = server.db
    .select({ gameId: gameExternalId.gameId })
    .from(gameExternalId)
    .where(eq(gameExternalId.externalId, igdbId))
    .get();
  if (!row) throw new Error(`No game ${igdbId}`);
  return row.gameId;
}

/** A collection with every kind of record: an import, its history, a rating, a note, a playthrough. */
async function fill(server: TestServer, cookie: string) {
  const connected = await server.request("/api/connections/connect", {
    body: { provider: "steam", profile: STEAM_ID },
    cookie,
  });
  expect(connected.status).toBe(200);
  await runJobs(server);

  // A second sync a day later, so that there is play between two snapshots.
  clock = new Date("2026-03-11T20:00:00Z");
  owned = [
    { appid: 620, name: "Portal 2", playtime_forever: 120 },
    { appid: 1145360, name: "Hades", playtime_forever: 390, rtime_last_played: 1773252000 },
  ];
  const { connectionId, userId } = server.db
    .select({ connectionId: connection.id, userId: connection.userId })
    .from(connection)
    .get() ?? { connectionId: "", userId: "" };
  server.jobs.enqueue("library.sync", { userId, connectionId }, { userId });
  await runJobs(server);

  const hades = gameIdOf(server, "113112");
  const celeste = (
    await json<{ games: { id: string; name: string }[] }>(
      server.request("/api/catalog/search?q=Celeste&limit=5", { cookie }),
    )
  ).games.find((found) => found.name === "Celeste");

  await server.request("/api/library/set", {
    body: { gameId: hades, status: "completed", rating: 9 },
    cookie,
  });
  expect(celeste).toBeDefined();
  await server.request("/api/library/set", {
    body: { gameId: celeste?.id ?? "", status: "want" },
    cookie,
  });
  await server.request("/api/library/note", {
    body: { gameId: hades, note: '\u0418\u0433\u0440\u0430, "x"' },
    cookie,
  });
  await server.request("/api/playthroughs/add", {
    body: {
      gameId: hades,
      platform: null,
      startedOn: "2026-03-01",
      finishedOn: "2026-03-11",
      result: "completed",
      note: "",
    },
    cookie,
  });
  await server.request("/api/diary/add", {
    body: { gameId: hades, date: "2026-03-11", minutes: 90, platform: null, text: "The end" },
    cookie,
  });
  await server.request("/api/library/view", {
    body: { libraryView: "list", showNames: true, diaryView: "calendar" },
    cookie,
  });
  await server.request("/api/auth/language", { body: { language: "ru" }, cookie });
  return { hades, celeste };
}

async function exportJson(server: TestServer, cookie: string) {
  const response = await server.request("/api/data/export.json", { cookie });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mainquest-export-2026-03-11.json"',
  );
  return response.text();
}

function upload(server: TestServer, cookie: string, text: string) {
  const form = new FormData();
  form.set("file", new File([text], "export.json", { type: "application/json" }));
  return server.app.request(`${TEST_URL}/api/data/import`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
}

/** What a person sees, with the server's own IDs taken out: those differ between servers. */
async function screens(server: TestServer, cookie: string) {
  const read = async (target: string): Promise<unknown> =>
    JSON.parse(
      JSON.stringify(await json(server.request(target, { cookie }))).replaceAll(UUID, "-"),
    ) as unknown;
  return {
    library: await read("/api/library?sort=name"),
    diary: await read("/api/diary"),
    year: await read("/api/stats/year?year=2026&language=en"),
    stats: await read("/api/stats?language=en"),
    view: await read("/api/library/view"),
    language: (
      await json<{ user: { language: string | null } }>(
        server.request("/api/auth/state", { cookie }),
      )
    ).user.language,
  };
}

interface ImportBody {
  import: {
    status: string;
    total: number;
    done: number;
    imported: number;
    missing: string[];
    error: string | null;
  };
}

describe("export and import", () => {
  it("moves a whole collection to a fresh server", async () => {
    reset();
    const before = start();
    const { cookie } = await admin(before);
    await fill(before, cookie);
    const text = await exportJson(before, cookie);
    const seen = await screens(before, cookie);

    const after = start();
    const { cookie: newCookie } = await admin(after);
    const uploaded = await upload(after, newCookie, text);
    expect(uploaded.status).toBe(202);
    await runJobs(after);

    const status = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(status.import).toMatchObject({ status: "done", imported: 3, missing: [], error: null });
    expect(await screens(after, newCookie)).toEqual(seen);

    // The connection came back and synced on its own, keeping the history from before.
    const cards = await json<{
      cards: { connection: { status: string; firstSnapshotDate: string } | null }[];
    }>(after.request("/api/connections", { cookie: newCookie }));
    expect(cards.cards[0]?.connection).toMatchObject({
      status: "ok",
      firstSnapshotDate: "2026-03-10",
    });
  });

  it("keeps secrets, server IDs and other people out of the file", async () => {
    reset();
    const server = start();
    const { cookie, userId } = await admin(server);
    await fill(server, cookie);
    const member = await server.createMember(cookie);
    const memberGame = gameIdOf(server, "72");
    await server.request("/api/library/set", {
      body: { gameId: memberGame, status: "want" },
      cookie: member.cookie,
    });
    await server.request("/api/library/note", {
      body: { gameId: memberGame, note: "the member's own words" },
      cookie: member.cookie,
    });

    const text = await exportJson(server, cookie);
    const hash = server.db.$client
      .prepare("select password from account where user_id = ?")
      .get(userId) as { password: string };
    expect(text).not.toContain(hash.password);
    expect(text).not.toContain(STEAM_KEY);
    expect(text).not.toContain("the member's own words");
    expect(text.match(UUID)).toBeNull();

    const theirs = JSON.parse(
      await (await server.request("/api/data/export.json", { cookie: member.cookie })).text(),
    ) as {
      library: { status: string }[];
      connections: unknown[];
    };
    expect(theirs.library).toEqual([expect.objectContaining({ status: "want" })]);
    expect(theirs.connections).toEqual([]);
  });

  it("zips the tables for a spreadsheet", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    await fill(server, cookie);

    const response = await server.request("/api/data/export.zip", { cookie });
    expect(response.headers.get("content-type")).toBe("application/zip");
    const files = unzip(Buffer.from(await response.arrayBuffer()));
    expect([...files.keys()]).toEqual([
      "library.csv",
      "playthroughs.csv",
      "diary.csv",
      "playtime.csv",
    ]);
    const library = files.get("library.csv") ?? "";
    expect(library.startsWith("﻿name,igdb_id,status,rating,note,added_at,updated_at\r\n")).toBe(
      true,
    );
    expect(library).toContain('Hades,113112,completed,9,"\u0418\u0433\u0440\u0430, ""x""",');
    expect(files.get("playtime.csv")).toContain("steam,1145360,Hades,2026-03-11T20:00:00.000Z,90,");
  });

  it("takes a file only into an empty collection", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    await fill(server, cookie);
    const text = await exportJson(server, cookie);

    const refused = await upload(server, cookie, text);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ code: "library_not_empty" });
    expect(await json(server.request("/api/data/import", { cookie }))).toEqual({ import: null });
  });

  it("tells a stranger's file and a newer one apart", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    const stranger = await upload(server, cookie, '{"hello":"world"}');
    expect(await stranger.json()).toEqual({ code: "invalid_file" });
    const broken = await upload(server, cookie, "{not json");
    expect(await broken.json()).toEqual({ code: "invalid_file" });
    const newer = await upload(server, cookie, '{"format":"mainquest-export","version":2}');
    expect(newer.status).toBe(400);
    expect(await newer.json()).toEqual({ code: "newer_version" });
  });

  it("waits for the catalog keys", async () => {
    reset();
    const server = start({});
    const { cookie } = await admin(server);
    const refused = await upload(server, cookie, '{"format":"mainquest-export","version":1}');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ code: "catalog_unconfigured" });
  });

  it("leaves behind games IGDB no longer has, with their records", async () => {
    reset();
    const before = start();
    const { cookie } = await admin(before);
    await fill(before, cookie);
    const text = await exportJson(before, cookie);

    catalog = catalog.filter(({ id }) => id !== 113112);
    const after = start();
    const { cookie: newCookie } = await admin(after);
    await upload(after, newCookie, text);
    await runJobs(after);

    const status = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(status.import).toMatchObject({ status: "done", imported: 2, missing: ["Hades"] });
    const library = await json<{ items: { name: string }[] }>(
      after.request("/api/library?sort=name", { cookie: newCookie }),
    );
    expect(library.items.map(({ name }) => name)).toEqual(["Celeste", "Portal 2"]);
    const diary = JSON.stringify(await json(after.request("/api/diary", { cookie: newCookie })));
    expect(diary).not.toContain("The end");
  });

  it("goes on after IGDB fails, without a second copy of any game", async () => {
    reset();
    const before = start();
    const { cookie } = await admin(before);
    await fill(before, cookie);
    const text = await exportJson(before, cookie);

    const after = start();
    const { cookie: newCookie } = await admin(after);
    await upload(after, newCookie, text);
    igdbDown = true;
    await runJobs(after);
    const waiting = await json<ImportBody>(
      after.request("/api/data/import", { cookie: newCookie }),
    );
    expect(waiting.import).toMatchObject({ status: "running", done: 0, total: 3 });

    igdbDown = false;
    clock = new Date(clock.getTime() + 24 * 60 * 60_000);
    await runJobs(after);
    const status = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(status.import).toMatchObject({ status: "done", done: 3, imported: 3 });
    expect(after.db.select().from(game).all()).toHaveLength(3);
  });

  it("finishes an import the server was stopped in the middle of", async () => {
    reset();
    const before = start();
    const { cookie } = await admin(before);
    await fill(before, cookie);
    const text = await exportJson(before, cookie);

    const after = start();
    const { cookie: newCookie } = await admin(after);
    await upload(after, newCookie, text);
    // One game came in, then the process died with the job still leased.
    await after.request("/api/catalog/search?q=Portal&limit=5", { cookie: newCookie });
    after.db
      .update(job)
      .set({ status: "running", lockedUntil: new Date(clock.getTime() - 1000) })
      .where(eq(job.type, "data.import"))
      .run();

    const restarted = createServer({
      db: after.db,
      appSecret: "test-secret-test-secret-test-secret",
      appUrl: TEST_URL,
      dataDir: after.dir,
      fetch,
      environmentKeys: KEYS,
      steamPace: () => Promise.resolve(),
      igdbPace: () => Promise.resolve(),
      now: () => clock,
      serverTimeZone: "UTC",
    });
    for (let turn = 0; turn < 100 && (await restarted.jobs.runNext()); turn += 1);

    const status = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(status.import).toMatchObject({ status: "done", imported: 3, missing: [] });
    expect(after.db.select().from(game).all()).toHaveLength(3);
  });

  it("writes nothing when the records fail, and takes the file again", async () => {
    reset();
    const before = start();
    const { cookie } = await admin(before);
    await fill(before, cookie);
    const text = await exportJson(before, cookie);
    const file = JSON.parse(text) as { connections: { snapshots: unknown[] }[] };
    const first = file.connections[0];
    if (!first) throw new Error("No connection");
    // A snapshot twice breaks the table's key halfway through the records.
    first.snapshots.push(first.snapshots[0]);

    const after = start();
    const { cookie: newCookie, userId } = await admin(after);
    await upload(after, newCookie, JSON.stringify(file));
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await runJobs(after);
      clock = new Date(clock.getTime() + 24 * 60 * 60_000);
    }
    const failed = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(failed.import).toMatchObject({ status: "failed", error: "unknown" });
    const empty = await json<{ items: unknown[] }>(
      after.request("/api/library", { cookie: newCookie }),
    );
    expect(empty.items).toEqual([]);
    expect(after.db.select().from(connection).where(eq(connection.userId, userId)).all()).toEqual(
      [],
    );

    expect((await upload(after, newCookie, text)).status).toBe(202);
    await runJobs(after);
    const done = await json<ImportBody>(after.request("/api/data/import", { cookie: newCookie }));
    expect(done.import).toMatchObject({ status: "done", imported: 3 });
  });

  it("waits for the admin's PlayStation token on a server without one", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    const file = {
      format: "mainquest-export",
      version: 1,
      exportedAt: "2026-03-10T12:00:00.000Z",
      account: { name: "Ada", email: "ada@example.com" },
      settings: { libraryView: "grid6", showNames: false, diaryView: "feed", timeZone: null },
      games: [],
      library: [],
      activity: [],
      connections: [
        {
          provider: "psn",
          externalId: "1234567890",
          profileInput: "ada",
          displayName: "ada",
          live: true,
          createdAt: "2026-03-01T12:00:00.000Z",
          syncedAt: "2026-03-09T12:00:00.000Z",
          items: [],
          snapshots: [
            {
              externalId: "NPWR1",
              date: "2026-03-09",
              minutes: 60,
              takenAt: "2026-03-09T12:00:00.000Z",
              lastPlayedAt: null,
            },
          ],
          changes: [],
        },
      ],
    };
    expect((await upload(server, cookie, JSON.stringify(file))).status).toBe(202);
    await runJobs(server);
    const row = server.db.select().from(connection).get();
    expect(row).toMatchObject({ provider: "psn", status: "no_key" });
    expect(server.db.select().from(playtimeSnapshot).all()).toHaveLength(1);
    // A file from before the language was kept leaves it to the browser.
    const state = await json<{ user: { language: string | null } }>(
      server.request("/api/auth/state", { cookie }),
    );
    expect(state.user.language).toBeNull();
  });

  it("asks for a new Epic sign-in on the new server, with the history in place", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    const file = {
      format: "mainquest-export",
      version: 1,
      exportedAt: "2027-01-01T12:00:00.000Z",
      account: { name: "Ada", email: "ada@example.com" },
      settings: { libraryView: "grid6", showNames: false, diaryView: "feed", timeZone: null },
      games: [],
      library: [],
      activity: [],
      connections: [
        {
          provider: "epic",
          externalId: "0a1b2c",
          profileInput: "QuietComet",
          displayName: "QuietComet",
          live: true,
          createdAt: "2026-12-01T12:00:00.000Z",
          syncedAt: "2026-12-31T12:00:00.000Z",
          items: [],
          snapshots: [
            {
              externalId: "Fortnite",
              date: "2026-12-31",
              minutes: 60,
              takenAt: "2026-12-31T12:00:00.000Z",
              lastPlayedAt: null,
            },
          ],
          changes: [],
        },
      ],
    };
    expect((await upload(server, cookie, JSON.stringify(file))).status).toBe(202);
    await runJobs(server);
    expect(server.db.select().from(connection).get()).toMatchObject({
      provider: "epic",
      status: "signed_out",
      credentials: null,
    });
    expect(server.db.select().from(playtimeSnapshot).all()).toHaveLength(1);
  });

  it(
    "keeps the server answering while a big collection streams out",
    { timeout: 60_000 },
    async () => {
      reset();
      const server = start();
      const { cookie, userId } = await admin(server);
      seed(server, userId, 20_000, 300_000);

      const json = await whileDownloading(server, "/api/data/export.json", cookie);
      const file = JSON.parse(json.body.toString("utf8")) as {
        library: unknown[];
        connections: { snapshots: unknown[] }[];
      };
      expect(file.library).toHaveLength(20_000);
      expect(file.connections[0]?.snapshots).toHaveLength(300_000);
      expect(json.slowest).toBeLessThan(200);

      const zip = await whileDownloading(server, "/api/data/export.zip", cookie);
      const tables = unzip(zip.body);
      expect(tables.get("library.csv")?.split("\r\n")).toHaveLength(20_002);
      expect(tables.get("playtime.csv")?.split("\r\n")).toHaveLength(300_002);
      expect(zip.slowest).toBeLessThan(200);
    },
  );
});

describe("copies of the database", () => {
  it("makes a copy by hand and hands it to the admin", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    expect((await server.request("/api/admin/backups", { method: "POST", cookie })).status).toBe(
      200,
    );
    const busy = await server.request("/api/admin/backups", { method: "POST", cookie });
    expect(busy.status).toBe(409);
    const waiting = await json<{ running: boolean }>(
      server.request("/api/admin/backups", { cookie }),
    );
    expect(waiting.running).toBe(true);

    await runJobs(server);
    const list = await json<{
      backups: { name: string; kind: string; bytes: number }[];
      running: boolean;
    }>(server.request("/api/admin/backups", { cookie }));
    expect(list.running).toBe(false);
    expect(list.backups).toEqual([
      expect.objectContaining({ name: "manual-2026-03-10T12-00-00-000Z.db", kind: "manual" }),
    ]);

    const download = await server.request(`/api/admin/backups/${list.backups[0]?.name ?? ""}`, {
      cookie,
    });
    expect(download.status).toBe(200);
    const copy = path.join(server.dir, "downloaded.db");
    writeFileSync(copy, Buffer.from(await download.arrayBuffer()));
    const sqlite = openSqlite(copy);
    expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(sqlite.prepare("select count(*) as count from user").get()).toEqual({ count: 1 });
    sqlite.close();
  });

  it("keeps the newest seven copies and the server's own", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    const dir = backupDirOf(server.dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "pre-migration-2026-01-01T00-00-00-000Z-abcdef12.db"), "old");
    for (let copy = 0; copy < 8; copy += 1) {
      clock = new Date(clock.getTime() + 60_000);
      await server.request("/api/admin/backups", { method: "POST", cookie });
      await runJobs(server);
    }
    const list = await json<{ backups: { name: string; kind: string }[] }>(
      server.request("/api/admin/backups", { cookie }),
    );
    expect(list.backups.filter(({ kind }) => kind === "manual")).toHaveLength(7);
    expect(list.backups.at(-1)).toMatchObject({ kind: "migration" });
    expect(list.backups.some(({ name }) => name.includes("12-01-00"))).toBe(false);
  });

  it("shows nothing to anyone but the admin", async () => {
    reset();
    const server = start();
    const { cookie } = await admin(server);
    await server.request("/api/admin/backups", { method: "POST", cookie });
    await runJobs(server);
    const member = await server.createMember(cookie);
    const name = "manual-2026-03-10T12-00-00-000Z.db";

    expect(
      (await server.request(`/api/admin/backups/${name}`, { cookie: member.cookie })).status,
    ).toBe(404);
    expect((await server.request("/api/admin/backups", { cookie: member.cookie })).status).toBe(
      403,
    );
    expect((await server.request("/api/admin/backups/..%2Fmainquest.db", { cookie })).status).toBe(
      404,
    );
    expect((await server.request(`/api/admin/backups/${name}`)).status).toBe(404);
  });
});

/** Downloads a file while timing the health check, to see the server stays responsive. */
async function whileDownloading(server: TestServer, target: string, cookie: string) {
  const state = { finished: false };
  const download = server
    .request(target, { cookie })
    .then(async (response) => Buffer.from(await response.arrayBuffer()))
    .finally(() => {
      state.finished = true;
    });
  let slowest = 0;
  while (!state.finished) {
    const started = performance.now();
    await server.request("/healthz");
    slowest = Math.max(slowest, performance.now() - started);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { body: await download, slowest };
}

/** Reads back the archive the way an archiver would: through the central directory. */
function unzip(archive: Buffer): Map<string, string> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let index = 0; index < count; index += 1) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const crc = archive.readUInt32LE(at + 16);
    const size = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const offset = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const localName = archive.readUInt16LE(offset + 26);
    const start = offset + 30 + localName;
    const data = inflateRawSync(archive.subarray(start, start + size));
    expect(crc32(data)).toBe(crc);
    files.set(name, data.toString("utf8"));
    at += 46 + nameLength;
  }
  return files;
}

/** A collection far bigger than anyone's, written straight into the tables. */
function seed(server: TestServer, userId: string, games: number, snapshots: number) {
  const sqlite = server.db.$client;
  const at = Date.parse("2026-01-01T00:00:00Z");
  const connectionId = randomUUIDv7();
  sqlite.transaction(() => {
    const addGame = sqlite.prepare(
      "insert into game (id, name, genres, platforms, igdb_url, fetched_at) values (?, ?, '[]', '[]', '', ?)",
    );
    const link = sqlite.prepare(
      "insert into game_external_id (game_id, provider, external_id) values (?, 'igdb', ?)",
    );
    const entry = sqlite.prepare(
      "insert into library_entry (id, user_id, game_id, status, note, added_at, updated_at) values (?, ?, ?, 'want', '', ?, ?)",
    );
    for (let index = 0; index < games; index += 1) {
      const id = randomUUIDv7();
      addGame.run(id, `Game ${String(index)}`, at);
      link.run(id, String(index + 1));
      entry.run(randomUUIDv7(), userId, id, at, at);
    }
    sqlite
      .prepare(
        "insert into connection (id, user_id, provider, external_id, profile_input, status, created_at) values (?, ?, 'steam', ?, ?, 'ok', ?)",
      )
      .run(connectionId, userId, STEAM_ID, STEAM_ID, at);
    const snapshot = sqlite.prepare(
      "insert into playtime_snapshot (connection_id, external_id, date, minutes, taken_at) values (?, ?, '2026-01-01', ?, ?)",
    );
    const change = sqlite.prepare(
      "insert into playtime_change (connection_id, external_id, taken_at, minutes) values (?, ?, ?, 1)",
    );
    for (let index = 0; index < snapshots; index += 1) {
      snapshot.run(connectionId, String(index % 500), index, at + index * 1000);
      change.run(connectionId, String(index % 500), at + index * 1000);
    }
  })();
}
