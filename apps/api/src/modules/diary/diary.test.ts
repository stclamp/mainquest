import { randomUUIDv7 } from "node:crypto";
import {
  achievement,
  achievementEarned,
  achievementSummary,
  connection,
  game,
  importItem,
  playtimeSnapshot,
} from "@mainquest/db";
import { eq } from "drizzle-orm";
import type { FeedDay, FeedItem, Playthrough } from "@mainquest/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

let server: TestServer;
let cookie: string;
let adminId: string;
let clock: Date;

const TODAY = "2026-11-13";

function addGame(name: string, platforms = [{ slug: "win", name: "PC (Microsoft Windows)" }]) {
  const id = randomUUIDv7();
  server.db
    .insert(game)
    .values({
      id,
      name,
      genres: [],
      platforms,
      igdbUrl: "https://www.igdb.com/games/test",
      fetchedAt: new Date(),
    })
    .run();
  return id;
}

async function call(path: string, body?: object, as = cookie) {
  return server.request(`/api/${path}`, { ...(body === undefined ? {} : { body }), cookie: as });
}

async function ok<T>(path: string, body?: object, as = cookie): Promise<T> {
  const response = await call(path, body, as);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

const setStatus = (gameId: string, status: string) => ok("library/set", { gameId, status });
const playthroughs = (gameId: string) => ok<Playthrough[]>(`playthroughs?gameId=${gameId}`);
const feed = (query = "") =>
  ok<{ days: FeedDay[]; nextBefore: string | null }>(`diary?language=en${query}`);
const kinds = (day: FeedDay | undefined) => day?.items.map((item) => item.kind);

function addConnection(provider: "steam" | "psn" = "steam") {
  const id = randomUUIDv7();
  server.db
    .insert(connection)
    .values({
      id,
      userId: adminId,
      provider,
      externalId: id,
      profileInput: "someone",
      status: "ok",
      createdAt: new Date(),
    })
    .run();
  return id;
}

let externalId = 0;
function importGame(connectionId: string, gameId: string, minutes: number) {
  externalId += 1;
  const external = String(externalId);
  server.db
    .insert(importItem)
    .values({
      id: randomUUIDv7(),
      connectionId,
      externalId: external,
      name: "Imported",
      minutes,
      state: "matched",
      gameId,
    })
    .run();
  return external;
}

beforeEach(async () => {
  clock = new Date(`${TODAY}T12:00:00Z`);
  server = createTestServer({ now: () => clock, serverTimeZone: "UTC" });
  ({ cookie } = await server.createFirstAdmin());
  const state = await server.request("/api/auth/state", { cookie });
  adminId = ((await state.json()) as { user: { id: string } }).user.id;
});

afterEach(() => {
  server.close();
});

describe("playthroughs follow the status", () => {
  it("opens one on playing, closes it on completed, and starts a second on playing again", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    expect(await playthroughs(hades)).toMatchObject([
      { number: 1, startedOn: TODAY, finishedOn: null, result: "playing" },
    ]);

    await setStatus(hades, "completed");
    expect(await playthroughs(hades)).toMatchObject([{ result: "completed", finishedOn: TODAY }]);

    clock = new Date("2026-11-14T12:00:00Z");
    await setStatus(hades, "playing");
    expect(await playthroughs(hades)).toMatchObject([
      { number: 1, result: "completed" },
      { number: 2, result: "playing", startedOn: "2026-11-14" },
    ]);
  });

  it("takes back what a status did on the same day", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    await setStatus(hades, "want");
    expect(await playthroughs(hades)).toEqual([]);

    await setStatus(hades, "playing");
    await setStatus(hades, "completed");
    await setStatus(hades, "playing");
    expect(await playthroughs(hades)).toMatchObject([{ result: "playing", finishedOn: null }]);
  });

  it("keeps a playthrough of weeks that a status closed and reopened today", async () => {
    const hades = addGame("Hades");
    clock = new Date("2026-11-01T12:00:00Z");
    await setStatus(hades, "playing");
    clock = new Date(`${TODAY}T12:00:00Z`);
    await setStatus(hades, "completed");
    await setStatus(hades, "playing");
    await setStatus(hades, "want");
    expect(await playthroughs(hades)).toMatchObject([
      { startedOn: "2026-11-01", finishedOn: null, result: "playing" },
    ]);
  });

  /** A game from Steam with its hours at noon on each given day. */
  function played(gameId: string, hours: [string, number][]) {
    const steam = addConnection("steam");
    const external = importGame(steam, gameId, hours.at(-1)?.[1] ?? 0);
    for (const [date, minutes] of hours) {
      server.db
        .insert(playtimeSnapshot)
        .values({
          connectionId: steam,
          externalId: external,
          date,
          minutes,
          takenAt: new Date(`${date}T12:00:00Z`),
        })
        .run();
    }
  }

  it("starts one on the first day of the week's play, not on the day of the status", async () => {
    const factorio = addGame("Factorio");
    // Play on the 2nd is from before the week and belongs to no playthrough.
    played(factorio, [
      ["2026-11-01", 0],
      ["2026-11-02", 30],
      ["2026-11-10", 30],
      ["2026-11-11", 90],
      ["2026-11-12", 150],
    ]);
    await setStatus(factorio, "playing");
    expect(await playthroughs(factorio)).toMatchObject([
      { startedOn: "2026-11-11", result: "playing" },
    ]);

    await setStatus(factorio, "want");
    expect(await playthroughs(factorio)).toEqual([]);
  });

  it("leaves the play of the last playthrough to it", async () => {
    const factorio = addGame("Factorio");
    played(factorio, [
      ["2026-11-10", 0],
      ["2026-11-11", 60],
      ["2026-11-12", 120],
    ]);
    clock = new Date("2026-11-11T12:00:00Z");
    await setStatus(factorio, "playing");
    clock = new Date("2026-11-12T12:00:00Z");
    await setStatus(factorio, "completed");
    clock = new Date(`${TODAY}T12:00:00Z`);
    await setStatus(factorio, "playing");
    expect(await playthroughs(factorio)).toMatchObject([
      { startedOn: "2026-11-11", finishedOn: "2026-11-12" },
      { startedOn: TODAY, result: "playing" },
    ]);
  });

  it("writes a completion without a running playthrough to the diary on its own", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "want");
    await setStatus(hades, "completed");
    expect(await playthroughs(hades)).toEqual([]);
    const { days } = await feed();
    expect(days[0]?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "status", status: "completed" })]),
    );
  });

  it("follows a status set for many games at once", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "want");
    await ok("library/bulk/status", { selection: { ids: [hades] }, status: "playing" });
    expect(await playthroughs(hades)).toHaveLength(1);
  });

  it("starts on the console of a trophy set shared with the PC version", async () => {
    const psn = addConnection("psn");
    const ragnarok = addGame("God of War Ragnar\u00f6k", [
      { slug: "ps5", name: "PlayStation 5" },
      { slug: "win", name: "PC (Microsoft Windows)" },
    ]);
    const external = importGame(psn, ragnarok, 2639);
    server.db
      .insert(achievementSummary)
      .values({
        connectionId: psn,
        setId: "NPWR5",
        externalId: external,
        name: "God of War Ragnar\u00f6k",
        platform: "PS5,PSPC",
        earned: 10,
        total: 36,
        progress: 30,
        platinum: false,
      })
      .run();
    await setStatus(ragnarok, "playing");
    expect(await playthroughs(ragnarok)).toMatchObject([{ platform: "ps5" }]);
  });

  it("starts on the platform of the only service the game came from", async () => {
    const fromSteam = addGame("Portal 2");
    importGame(addConnection("steam"), fromSteam, 60);
    await setStatus(fromSteam, "playing");
    expect(await playthroughs(fromSteam)).toMatchObject([{ platform: "win" }]);

    const psn = addConnection("psn");
    const fromPsn = addGame("Astro Bot", [{ slug: "ps5", name: "PlayStation 5" }]);
    const external = importGame(psn, fromPsn, 600);
    server.db
      .insert(achievementSummary)
      .values({
        connectionId: psn,
        setId: "NPWR1",
        externalId: external,
        name: "Astro Bot",
        platform: "PS5",
        earned: 1,
        total: 10,
        progress: 10,
        platinum: false,
      })
      .run();
    await setStatus(fromPsn, "playing");
    expect(await playthroughs(fromPsn)).toMatchObject([
      { platform: "ps5", platformName: "PlayStation 5" },
    ]);
  });
});

describe("editing playthroughs", () => {
  it("adds, numbers by start date, edits and removes", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    const old = await ok<Playthrough>("playthroughs/add", {
      gameId: dredge,
      platform: "win",
      startedOn: "2024-03-02",
      finishedOn: "2024-03-19",
      result: "completed",
      note: "",
    });
    expect(old.number).toBe(1);
    expect((await playthroughs(dredge)).map((p) => p.number)).toEqual([1, 2]);

    const moved = await ok<Playthrough>("playthroughs/update", {
      ...old,
      id: old.id,
      startedOn: "2026-11-01",
      finishedOn: "2026-11-02",
    });
    expect(moved.number).toBe(1);

    await ok("playthroughs/remove", { id: old.id });
    expect(await playthroughs(dredge)).toHaveLength(1);
  });

  it("refuses an end before the start, a running one with an end, and a day ahead", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "want");
    const base = { gameId: dredge, platform: null, note: "" };
    const bad = [
      { ...base, startedOn: "2026-11-10", finishedOn: "2026-11-01", result: "completed" },
      { ...base, startedOn: "2026-11-10", finishedOn: "2026-11-11", result: "playing" },
      { ...base, startedOn: null, finishedOn: null, result: "dropped" },
    ];
    for (const body of bad) expect((await call("playthroughs/add", body)).status).toBe(400);
    const future = await call("playthroughs/add", {
      ...base,
      startedOn: "2026-12-01",
      finishedOn: null,
      result: "playing",
    });
    expect(future.status).toBe(400);
    expect(((await future.json()) as { code: string }).code).toBe("DATE_IN_FUTURE");
  });
});

describe("notes", () => {
  const note = (gameId: string, fields: object = {}) =>
    ok<{ id: string }>("diary/add", {
      gameId,
      date: TODAY,
      minutes: 90,
      platform: null,
      text: "Reached the Marrows",
      ...fields,
    });

  it("count as play time for a game with no imported hours", async () => {
    const dredge = addGame("Dredge");
    const portal = addGame("Portal 2");
    await setStatus(dredge, "playing");
    await setStatus(portal, "playing");
    await note(dredge, { minutes: 90 });
    await note(dredge, { minutes: 320, date: "2026-11-12" });
    await note(portal, { minutes: 30 });

    const entry = await ok<{ playtime: { minutes: number; fromDiary: boolean } }>(
      `library/entry?gameId=${dredge}`,
    );
    expect(entry.playtime).toMatchObject({ minutes: 410, fromDiary: true });
    const list = await ok<{ items: { name: string; minutes: number | null }[] }>(
      "library?sort=playtime",
    );
    expect(list.items.map(({ name, minutes }) => [name, minutes])).toEqual([
      ["Dredge", 410],
      ["Portal 2", 30],
    ]);
  });

  it("leave imported hours as they are and stay out of the day's total", async () => {
    const gta = addGame("Grand Theft Auto V");
    importGame(addConnection("steam"), gta, 15_000);
    await setStatus(gta, "playing");
    await note(gta, { minutes: 120 });

    const entry = await ok<{ playtime: { minutes: number; fromDiary: boolean } }>(
      `library/entry?gameId=${gta}`,
    );
    expect(entry.playtime).toMatchObject({ minutes: 15_000, fromDiary: false });
    const { days } = await feed();
    expect(days[0]).toMatchObject({ date: TODAY, minutes: 0 });
    expect(days[0]?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "note", counted: false })]),
    );
  });

  it("need time or words, and a day that has come", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    const empty = { gameId: dredge, date: TODAY, minutes: null, platform: null, text: "  " };
    expect((await call("diary/add", empty)).status).toBe(400);
    const future = await call("diary/add", { ...empty, text: "Later", date: "2026-11-20" });
    expect(((await future.json()) as { code: string }).code).toBe("DATE_IN_FUTURE");
    expect((await call("diary/add", { ...empty, minutes: 1441 })).status).toBe(400);
  });

  it("are edited and removed, and the hours follow", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    const { id } = await note(dredge, { minutes: 60 });
    await ok("diary/update", { id, date: TODAY, minutes: 30, platform: "win", text: "" });
    const playtime = async () =>
      (await ok<{ playtime: { minutes: number } | null }>(`library/entry?gameId=${dredge}`))
        .playtime;
    expect(await playtime()).toMatchObject({ minutes: 30 });
    await ok("diary/remove", { id });
    expect(await playtime()).toBeNull();
  });

  it("belong to their author only", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    const { id } = await note(dredge);
    const other = await server.createMember(cookie);
    const body = { id, date: TODAY, minutes: 10, platform: null, text: "" };
    expect((await call("diary/update", body, other.cookie)).status).toBe(404);
    expect((await call("diary/remove", { id }, other.cookie)).status).toBe(404);
    const [own] = await playthroughs(dredge);
    expect((await call("playthroughs/remove", { id: own?.id }, other.cookie)).status).toBe(404);
    expect(
      (await call(`diary/add`, { ...body, gameId: dredge, text: "x" }, other.cookie)).status,
    ).toBe(404);
  });

  it("go with the game when it leaves the collection", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    await note(dredge);
    await ok("library/remove", { gameId: dredge });
    await setStatus(dredge, "want");
    expect(await playthroughs(dredge)).toEqual([]);
    const { days } = await feed();
    expect(days.flatMap((day) => day.items).filter((item) => item.kind === "note")).toEqual([]);
  });
});

describe("the feed", () => {
  /** A sync at noon, which tells of its own day. */
  function snapshot(connectionId: string, external: string, date: string, minutes: number) {
    server.db
      .insert(playtimeSnapshot)
      .values({
        connectionId,
        externalId: external,
        date,
        minutes,
        takenAt: new Date(`${date}T12:00:00Z`),
      })
      .run();
  }

  function earn(
    connectionId: string,
    external: string,
    setId: string,
    trophies: { id: string; at: string | null; type?: string }[],
    total = 50,
  ) {
    server.db
      .insert(achievementSummary)
      .values({
        connectionId,
        setId,
        externalId: external,
        name: "Set",
        platform: "PS5",
        earned: trophies.length,
        total,
        progress: 10,
        platinum: false,
      })
      .run();
    trophies.forEach(({ id, at, type = "bronze" }, position) => {
      server.db
        .insert(achievement)
        .values({
          provider: "psn",
          setId,
          achievementId: id,
          position,
          type,
          hidden: false,
          nameEn: `Trophy ${id}`,
          // The Russian name, kept as escapes.
          nameRu: `\u0422\u0440\u043e\u0444\u0435\u0439 ${id}`,
          detailEn: `Do ${id}`,
          detailRu: "",
          iconKey: "a".repeat(32),
        })
        .run();
      server.db
        .insert(achievementEarned)
        .values({
          connectionId,
          setId,
          achievementId: id,
          earnedAt: at === null ? null : new Date(at),
        })
        .run();
    });
  }

  it("starts a playthrough on the first day of the week's achievements or noted time", async () => {
    // The trophy of the 6th is from before the week; half past ten in UTC is the 11th in Kyiv.
    const astro = addGame("Astro Bot");
    const psn = addConnection("psn");
    earn(psn, importGame(psn, astro, 0), "NPWR1", [
      { id: "1", at: "2026-11-06T10:00:00Z" },
      { id: "2", at: "2026-11-10T22:30:00Z" },
    ]);
    await ok("connections/time-zone", { timeZone: "Europe/Kyiv" });
    await setStatus(astro, "want");
    await ok("diary/add", {
      gameId: astro,
      date: "2026-11-09",
      minutes: null,
      platform: null,
      text: "Only thoughts",
    });
    await setStatus(astro, "playing");
    expect(await playthroughs(astro)).toMatchObject([{ startedOn: "2026-11-11" }]);

    const dredge = addGame("Dredge");
    await setStatus(dredge, "want");
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-11-09",
      minutes: 45,
      platform: null,
      text: "First catch",
    });
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-11-08",
      minutes: null,
      platform: null,
      text: "Bought it",
    });
    await setStatus(dredge, "playing");
    expect(await playthroughs(dredge)).toMatchObject([{ startedOn: "2026-11-09" }]);
  });

  it("brings the day's play, ratings, additions and an import together", async () => {
    const steam = addConnection("steam");
    const rdr = addGame("Red Dead Redemption 2");
    await ok("library/set", { gameId: rdr, status: "playing" });
    const external = importGame(steam, rdr, 400);
    snapshot(steam, external, "2026-11-11", 100);
    snapshot(steam, external, "2026-11-12", 100);
    snapshot(steam, external, TODAY, 230);

    const ksp = addGame("Kerbal Space Program");
    await ok("library/set", { gameId: ksp, rating: 6 });
    await ok("library/set", { gameId: ksp, rating: 8 });
    await ok("library/set", { gameId: ksp, rating: 9 });

    const { days } = await feed();
    expect(days).toHaveLength(1);
    const [day] = days;
    expect(day?.minutes).toBe(130);
    const items = day?.items ?? [];
    expect(items.filter((item) => item.kind === "rated")).toMatchObject([{ rating: 9 }]);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "played", minutes: 130, provider: "steam" }),
        expect.objectContaining({ kind: "added", status: "playing" }),
        expect.objectContaining({ kind: "added", status: "completed" }),
        expect.objectContaining({ kind: "playthroughStart", number: 1 }),
      ]),
    );
  });

  it("puts a day's trophies of one game in one line, platinum apart, and years back", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "completed");
    const external = importGame(psn, gta, 0);
    earn(psn, external, "NPWR2", [
      { id: "1", at: "2026-07-12T10:00:00Z" },
      { id: "2", at: "2026-07-12T11:00:00Z" },
      { id: "3", at: "2026-07-12T12:00:00Z", type: "platinum" },
      { id: "4", at: "2018-01-05T12:00:00Z" },
      { id: "5", at: null },
    ]);

    const first = await feed();
    const july = first.days.find((day) => day.date === "2026-07-12");
    expect(kinds(july)).toEqual(["platinum", "achievements"]);
    const group = july?.items[1] as Extract<FeedItem, { kind: "achievements" }>;
    expect(group.items.map(({ name }) => name)).toEqual(["Trophy 2", "Trophy 1"]);
    expect(first.days.map(({ date }) => date)).toEqual([TODAY, "2026-07-12", "2018-01-05"]);
    expect(first.nextBefore).toBeNull();

    const russian = await ok<{ days: FeedDay[] }>(`diary?language=ru&gameId=${gta}`);
    const platinum = russian.days[1]?.items[0] as Extract<FeedItem, { kind: "platinum" }>;
    expect(platinum.item.name).toBe("\u0422\u0440\u043e\u0444\u0435\u0439 3");
  });

  it("pages by days with something in them", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    const external = importGame(psn, gta, 0);
    const trophies = Array.from({ length: 25 }, (_, i) => ({
      id: String(i),
      at: new Date(Date.UTC(2025, 0, 1 + i * 3, 12)).toISOString(),
    }));
    earn(psn, external, "NPWR3", trophies);

    const first = await feed();
    expect(first.days).toHaveLength(20);
    expect(first.nextBefore).toBe(first.days.at(-1)?.date);
    const second = await feed(`&before=${first.nextBefore ?? ""}`);
    expect(second.days).toHaveLength(6);
    expect(second.nextBefore).toBeNull();
    const all = [...first.days, ...second.days].map(({ date }) => date);
    expect(new Set(all).size).toBe(all.length);
  });

  it("files a night's session under the evening it was played", async () => {
    clock = new Date("2026-11-13T12:00:00Z");
    const psn = addConnection("psn");
    const ragnarok = addGame("God of War Ragnar\u00f6k");
    await setStatus(ragnarok, "playing");
    const external = importGame(psn, ragnarok, 2639);
    // Snapshots without a start of their own, as on a server that ran the older version.
    snapshot(psn, external, "2026-11-11", 2320);
    snapshot(psn, external, "2026-11-13", 2639);
    server.db
      .update(importItem)
      .set({ lastPlayedAt: new Date("2026-11-12T22:23:49Z") })
      .where(eq(importItem.externalId, external))
      .run();
    // The server's day is UTC here; in Kyiv the session ended at 00:23 on the 13th.
    await ok("connections/time-zone", { timeZone: "Europe/Kyiv" });

    const { days } = await feed(`&gameId=${ragnarok}`);
    expect(days.find(({ date }) => date === "2026-11-12")?.items).toEqual([
      expect.objectContaining({ kind: "played", minutes: 319 }),
    ]);
    expect(days.find(({ date }) => date === "2026-11-13")?.items.map((i) => i.kind)).not.toContain(
      "played",
    );
  });

  it("keeps an evening in place when the first night after an upgrade follows old snapshots", async () => {
    const psn = addConnection("psn");
    const ragnarok = addGame("God of War Ragnar\u00f6k");
    await setStatus(ragnarok, "playing");
    const external = importGame(psn, ragnarok, 2700);
    await ok("connections/time-zone", { timeZone: "Europe/Kyiv" });
    // Two snapshots as the upgrade leaves them: the morning of their day, no start of their own.
    for (const [date, minutes] of [
      ["2026-11-11", 2320],
      ["2026-11-13", 2639],
    ] as const) {
      server.db
        .insert(playtimeSnapshot)
        .values({
          connectionId: psn,
          externalId: external,
          date,
          minutes,
          takenAt: new Date(`${date}T03:00:00Z`),
        })
        .run();
    }
    // The next night's sync, after another evening of play on the 13th.
    clock = new Date("2026-11-14T12:00:00Z");
    server.db
      .insert(playtimeSnapshot)
      .values({
        connectionId: psn,
        externalId: external,
        date: "2026-11-13",
        minutes: 2700,
        takenAt: new Date("2026-11-14T02:00:05Z"),
        lastPlayedAt: new Date("2026-11-13T20:10:00Z"),
      })
      .run();

    const { days } = await feed(`&gameId=${ragnarok}`);
    const played = (date: string) =>
      days.find((day) => day.date === date)?.items.find((item) => item.kind === "played");
    expect(played("2026-11-12")).toMatchObject({ minutes: 319 });
    expect(played("2026-11-13")).toMatchObject({ minutes: 61 });
  });

  it("files play from a night sync without a last start under the day it tells of", async () => {
    const steam = addConnection("steam");
    const rdr = addGame("Red Dead Redemption 2");
    await setStatus(rdr, "playing");
    const external = importGame(steam, rdr, 160);
    // Filed as a sync files them: a morning snapshot under the evening before.
    for (const [date, minutes, takenAt] of [
      ["2026-11-11", 100, "2026-11-12T04:00:05Z"],
      ["2026-11-12", 160, "2026-11-13T04:00:05Z"],
    ] as const) {
      server.db
        .insert(playtimeSnapshot)
        .values({
          connectionId: steam,
          externalId: external,
          date,
          minutes,
          takenAt: new Date(takenAt),
        })
        .run();
    }
    const { days } = await feed(`&gameId=${rdr}`);
    expect(days.find(({ date }) => date === "2026-11-12")?.items).toEqual([
      expect.objectContaining({ kind: "played", minutes: 60 }),
    ]);
  });

  it("keeps play of a long gap that ends past the page it belongs to", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    const external = importGame(psn, gta, 0);
    const day = (back: number) =>
      new Date(Date.parse(`${TODAY}T12:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
    earn(
      psn,
      external,
      "NPWR6",
      Array.from({ length: 45 }, (_, back) => ({ id: String(back), at: `${day(back)}T12:00:00Z` })),
    );
    // No sync for 25 days, and the game was last started on a day of the second page.
    server.db
      .insert(playtimeSnapshot)
      .values([
        {
          connectionId: psn,
          externalId: external,
          date: day(30),
          minutes: 100,
          takenAt: new Date(`${day(29)}T04:00:00Z`),
        },
        {
          connectionId: psn,
          externalId: external,
          date: day(5),
          minutes: 400,
          takenAt: new Date(`${day(4)}T04:00:00Z`),
          lastPlayedAt: new Date(`${day(25)}T20:00:00Z`),
        },
      ])
      .run();

    const first = await feed();
    const second = await feed(`&before=${first.nextBefore ?? ""}`);
    expect(second.days.find(({ date }) => date === day(25))?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "played", minutes: 300 })]),
    );
  });

  it("measures each service's play from its own last sync before the page", async () => {
    const steam = addConnection("steam");
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "completed");
    const onSteam = importGame(steam, gta, 160);
    const onPsn = importGame(psn, gta, 30);
    // A trophy on each of 45 days fills two pages of the feed.
    const day = (back: number) =>
      new Date(Date.parse(`${TODAY}T12:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
    earn(
      psn,
      onPsn,
      "NPWR4",
      Array.from({ length: 45 }, (_, back) => ({ id: String(back), at: `${day(back)}T12:00:00Z` })),
    );
    // PlayStation last synced long before Steam did; both report on day 30.
    snapshot(psn, onPsn, "2026-08-01", 0);
    snapshot(steam, onSteam, "2026-09-01", 100);
    snapshot(psn, onPsn, day(30), 30);
    snapshot(steam, onSteam, day(30), 160);

    const first = await feed();
    const second = await feed(`&before=${first.nextBefore ?? ""}`);
    const played = second.days
      .find(({ date }) => date === day(30))
      ?.items.filter((item) => item.kind === "played");
    expect(played).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "steam", minutes: 60 }),
        expect.objectContaining({ provider: "psn", minutes: 30 }),
      ]),
    );
  });

  it("shows a playthrough's start and end on their own days, with how long it took", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "want");
    await ok("playthroughs/add", {
      gameId: dredge,
      platform: "win",
      startedOn: "2024-03-02",
      finishedOn: "2024-03-19",
      result: "completed",
      note: "",
    });
    const { days } = await feed(`&gameId=${dredge}`);
    expect(days.find((day) => day.date === "2024-03-19")?.items).toMatchObject([
      { kind: "playthroughEnd", number: 1, days: 18, result: "completed" },
    ]);
    expect(days.find((day) => day.date === "2024-03-02")?.items).toMatchObject([
      { kind: "playthroughStart", platformName: "PC (Microsoft Windows)" },
    ]);
  });

  it("folds many games marked at once into one line, and leaves a few as they are", async () => {
    const many = Array.from({ length: 7 }, (_, i) => addGame(`Game ${String(i)}`));
    const few = Array.from({ length: 5 }, (_, i) => addGame(`Other ${String(i)}`));
    for (const gameId of [...many, ...few]) await setStatus(gameId, "want");
    await ok("library/bulk/status", { selection: { ids: many }, status: "completed" });
    await ok("library/bulk/status", { selection: { ids: few }, status: "dropped" });

    const [today] = (await feed()).days;
    const items = today?.items ?? [];
    const folded = items.filter((item) => item.kind === "many");
    expect(folded.map((item) => item.status)).toEqual(["completed"]);
    expect(folded[0]?.games.map(({ name }) => name).sort()).toEqual(
      many.map((_, i) => `Game ${String(i)}`),
    );
    expect(
      items.filter((item) => item.kind === "status" && item.status === "dropped"),
    ).toHaveLength(5);
  });

  it("is empty for someone with nothing yet", async () => {
    expect(await feed()).toEqual({ days: [], nextBefore: null });
  });

  it("tells a trophy's description and moment, and a platinum's set", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    earn(psn, importGame(psn, gta, 0), "NPWR4", [
      { id: "1", at: "2026-07-12T10:00:00Z" },
      { id: "2", at: "2026-08-10T12:00:00Z", type: "platinum" },
    ]);

    const { days } = await feed();
    const platinum = days.find((day) => day.date === "2026-08-10")?.items[0];
    expect(platinum).toMatchObject({
      kind: "platinum",
      total: 50,
      complete: false,
      item: { id: "2", detail: "Do 2", earnedAt: "2026-08-10T12:00:00.000Z" },
    });
    expect(kinds(days.find((day) => day.date === "2026-08-10"))).toEqual(["platinum"]);
  });

  it("marks the day a set is earned whole, with when its first trophy came", async () => {
    const psn = addConnection("psn");
    const dishonored = addGame("Dishonored");
    await setStatus(dishonored, "want");
    earn(
      psn,
      importGame(psn, dishonored, 0),
      "NPWR5",
      [
        { id: "1", at: "2024-05-03T10:00:00Z" },
        { id: "2", at: "2026-08-03T10:00:00Z" },
        { id: "3", at: "2026-08-03T11:00:00Z" },
      ],
      3,
    );

    const { days } = await feed();
    const august = days.find((day) => day.date === "2026-08-03");
    expect(kinds(august)).toEqual(["complete", "achievements"]);
    expect(august?.items[0]).toMatchObject({
      kind: "complete",
      earned: 3,
      total: 3,
      firstOn: "2024-05-03",
      last: { id: "3", name: "Trophy 3" },
    });
    expect(kinds(days.find((day) => day.date === "2024-05-03"))).toEqual(["achievements"]);
  });

  it("gives a set with a platinum no second big day when add-ons close it later", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    earn(
      psn,
      importGame(psn, gta, 0),
      "NPWR7",
      [
        { id: "1", at: "2026-07-10T10:00:00Z", type: "platinum" },
        { id: "2", at: "2026-09-01T10:00:00Z" },
      ],
      2,
    );
    server.db
      .update(achievementSummary)
      .set({ platinum: true })
      .where(eq(achievementSummary.setId, "NPWR7"))
      .run();

    const { days } = await feed();
    expect(kinds(days.find((day) => day.date === "2026-09-01"))).toEqual(["achievements"]);
    expect(days.find((day) => day.date === "2026-07-10")?.items[0]).toMatchObject({
      kind: "platinum",
      complete: false,
    });
  });

  it("takes a platinum in the same second as the last trophy for the one that closed the set", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    earn(
      psn,
      importGame(psn, gta, 0),
      "NPWR8",
      [
        { id: "1", at: "2026-08-10T12:00:00Z", type: "platinum" },
        { id: "2", at: "2026-08-10T12:00:00Z" },
      ],
      2,
    );

    const august = (await feed()).days.find((day) => day.date === "2026-08-10");
    expect(august?.items[0]).toMatchObject({ kind: "platinum", complete: true });
    expect(kinds(august)).not.toContain("complete");
  });

  it("leaves the set to a platinum that closes it", async () => {
    const psn = addConnection("psn");
    const gta = addGame("Grand Theft Auto V");
    await setStatus(gta, "want");
    earn(
      psn,
      importGame(psn, gta, 0),
      "NPWR6",
      [
        { id: "1", at: "2026-08-10T10:00:00Z" },
        { id: "2", at: "2026-08-10T12:00:00Z", type: "platinum" },
      ],
      2,
    );

    const august = (await feed()).days.find((day) => day.date === "2026-08-10");
    expect(kinds(august)).toEqual(["platinum", "achievements"]);
    expect(august?.items[0]).toMatchObject({ total: 2, complete: true });
  });
});

describe("the calendar and the strip", () => {
  const range = (from: string, to: string) =>
    ok<{ days: FeedDay[]; start: string | null }>(`diary/range?language=en&from=${from}&to=${to}`);
  const strip = (query = "") =>
    ok<{
      days: { date: string; minutes: number; game: { gameId: string } | null; events: boolean }[];
      hoursSince: string | null;
    }>(`diary/strip${query}`);

  it("gives the days of a stretch, and where the diary starts", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "want");
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-08-10",
      minutes: 90,
      platform: null,
      text: "",
    });
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-07-02",
      minutes: 30,
      platform: null,
      text: "",
    });

    const august = await range("2026-07-27", "2026-09-06");
    expect(august.days.map(({ date }) => date)).toEqual(["2026-08-10"]);
    expect(august.days[0]?.minutes).toBe(90);
    expect(august.start).toBe("2026-07-02");
  });

  it("refuses a stretch longer than six weeks or turned around", async () => {
    expect((await call("diary/range?language=en&from=2026-07-01&to=2026-08-12")).status).toBe(400);
    expect((await call("diary/range?language=en&from=2026-08-02&to=2026-08-01")).status).toBe(400);
  });

  it("has a bar a day for ten weeks, led by the game played most", async () => {
    const dredge = addGame("Dredge");
    const hades = addGame("Hades");
    await setStatus(dredge, "want");
    await setStatus(hades, "want");
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-11-10",
      minutes: 30,
      platform: null,
      text: "",
    });
    await ok("diary/add", {
      gameId: hades,
      date: "2026-11-10",
      minutes: 90,
      platform: null,
      text: "",
    });

    const { days, hoursSince } = await strip();
    expect(days).toHaveLength(70);
    expect(days.at(-1)).toMatchObject({ date: TODAY, minutes: 0, events: true });
    expect(days.find((day) => day.date === "2026-11-10")).toMatchObject({
      minutes: 120,
      game: { gameId: hades },
      events: true,
    });
    expect(days[0]).toEqual({ date: "2026-09-05", minutes: 0, game: null, events: false });
    expect(hoursSince).toBeNull();
  });

  it("tells since when hours are known only for a game that has them", async () => {
    const steam = addConnection("steam");
    const rdr = addGame("Red Dead Redemption 2");
    const dredge = addGame("Dredge");
    await setStatus(rdr, "playing");
    await setStatus(dredge, "playing");
    const external = importGame(steam, rdr, 100);
    server.db
      .insert(playtimeSnapshot)
      .values({
        connectionId: steam,
        externalId: external,
        date: "2026-11-01",
        minutes: 100,
        takenAt: new Date("2026-11-01T12:00:00Z"),
      })
      .run();

    expect((await strip()).hoursSince).toBe("2026-11-01");
    expect((await strip(`?gameId=${rdr}`)).hoursSince).toBe("2026-11-01");
    expect((await strip(`?gameId=${dredge}`)).hoursSince).toBeNull();
  });

  it("shows nobody else's days", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "playing");
    const member = await server.createMember(cookie);

    const theirs = await ok<{ days: FeedDay[] }>(
      `diary/range?language=en&from=2026-11-01&to=2026-11-13`,
      undefined,
      member.cookie,
    );
    expect(theirs.days).toEqual([]);
    const strip = await ok<{ days: { events: boolean }[] }>(
      "diary/strip",
      undefined,
      member.cookie,
    );
    expect(strip.days.some((day) => day.events)).toBe(false);
  });

  it("ends a game's strip on its last day", async () => {
    const dredge = addGame("Dredge");
    await setStatus(dredge, "want");
    clock = new Date("2026-11-14T12:00:00Z");
    await ok("diary/add", {
      gameId: dredge,
      date: "2026-03-01",
      minutes: 30,
      platform: null,
      text: "",
    });
    const other = addGame("Hades");
    await setStatus(other, "playing");

    const { days } = await strip(`?gameId=${dredge}`);
    expect(days.at(-1)).toMatchObject({ date: "2026-11-13", events: true });
    expect(days.some((day) => day.game?.gameId === other)).toBe(false);
  });
});
