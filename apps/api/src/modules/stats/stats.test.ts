import { randomUUIDv7 } from "node:crypto";
import {
  buildPendingChanges,
  setSetting,
  achievement,
  achievementEarned,
  achievementSummary,
  connection,
  game,
  importItem,
  libraryEntry,
  playtimeSnapshot,
} from "@mainquest/db";
import type { StatsOverview, StatsYear } from "@mainquest/contracts";
import { trackChanges } from "@mainquest/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

let server: TestServer;
let cookie: string;
let adminId: string;
let clock: Date;

const TODAY = "2026-11-13";
const HOUR = 60;

function addGame(name: string, genres: string[] = [], backgroundImageId: string | null = null) {
  const id = randomUUIDv7();
  server.db
    .insert(game)
    .values({
      id,
      name,
      genres,
      backgroundImageId,
      platforms: [],
      igdbUrl: "https://www.igdb.com/games/test",
      fetchedAt: new Date(),
    })
    .run();
  return id;
}

async function ok<T>(path: string, body?: object, as = cookie): Promise<T> {
  const response = await server.request(`/api/${path}`, {
    ...(body === undefined ? {} : { body }),
    cookie: as,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

/** Snapshots written straight to the database get their play the way old ones do on an upgrade. */
function buildChanges() {
  setSetting(server.db, "playtime_changes_pending", "1");
  buildPendingChanges(server.db, trackChanges);
}

const overview = (as = cookie) => {
  buildChanges();
  return ok<StatsOverview>("stats?language=en", undefined, as);
};
const yearPage = (year: number | string, as = cookie) => {
  buildChanges();
  return ok<StatsYear>(`stats/year?year=${String(year)}&language=en`, undefined, as);
};
const finish = (gameId: string, finishedOn: string, result = "completed") =>
  ok("playthroughs/add", {
    gameId,
    platform: null,
    startedOn: finishedOn,
    finishedOn,
    result,
    note: "",
  });
const setStatus = (gameId: string, status: string) => ok("library/set", { gameId, status });
const note = (gameId: string, date: string, minutes: number, platform: string | null = null) =>
  ok("diary/add", { gameId, date, minutes, platform, text: "" });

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

/** A sync at noon, which tells of its own day. */
function snapshot(
  connectionId: string,
  external: string,
  date: string,
  minutes: number,
  extra: { takenAt?: Date; lastPlayedAt?: Date } = {},
) {
  server.db
    .insert(playtimeSnapshot)
    .values({
      connectionId,
      externalId: external,
      date,
      minutes,
      takenAt: extra.takenAt ?? new Date(`${date}T12:00:00Z`),
      lastPlayedAt: extra.lastPlayedAt ?? null,
    })
    .run();
}

function trophySet(
  connectionId: string,
  external: string,
  setId: string,
  platform: string,
  trophies: { id: string; at: string; type?: string }[] = [],
) {
  server.db
    .insert(achievementSummary)
    .values({
      connectionId,
      setId,
      externalId: external,
      name: "Set",
      platform,
      earned: trophies.length,
      total: 50,
      progress: 10,
      platinum: trophies.some(({ type }) => type === "platinum"),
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
        nameRu: "",
        detailEn: "",
        detailRu: "",
      })
      .run();
    server.db
      .insert(achievementEarned)
      .values({ connectionId, setId, achievementId: id, earnedAt: new Date(at) })
      .run();
  });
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

describe("hours", () => {
  it("take a game's imported hours over its notes", async () => {
    const elden = addGame("Elden Ring");
    await setStatus(elden, "playing");
    importGame(addConnection(), elden, 250 * HOUR);
    await note(elden, "2026-11-10", 2 * HOUR);

    const stats = await overview();
    expect(stats.topGames).toEqual([
      { game: expect.objectContaining({ gameId: elden }) as unknown, minutes: 250 * HOUR },
    ]);
    expect(stats.totals?.minutes).toBe(250 * HOUR);
    // No snapshots: the services' hours are not known by day, and the note doesn't count.
    expect(stats.years).toEqual([]);
  });

  it("add up a game's notes when nothing is imported, in total and in its year", async () => {
    const celeste = addGame("Celeste");
    await setStatus(celeste, "playing");
    await note(celeste, "2026-03-01", 90);
    await note(celeste, "2026-03-02", 90);

    const stats = await overview();
    expect(stats.totals?.minutes).toBe(3 * HOUR);
    expect(stats.years).toMatchObject([{ year: 2026, minutes: 3 * HOUR }]);
  });

  it("go by day from snapshots, and a year before the first has none", async () => {
    const steam = addConnection();
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    const external = importGame(steam, hades, 40 * HOUR);
    snapshot(steam, external, "2026-03-14", 30 * HOUR);
    snapshot(steam, external, "2026-03-15", 30 * HOUR);
    snapshot(steam, external, "2026-03-16", 30 * HOUR);
    snapshot(steam, external, "2026-03-17", 32 * HOUR);
    snapshot(steam, external, "2026-03-18", 32 * HOUR);
    snapshot(steam, external, "2026-10-02", 40 * HOUR);
    // A note of an imported game counts in no year either.
    await note(hades, "2025-06-01", 5 * HOUR);

    const stats = await overview();
    expect(stats.years).toEqual([
      { year: 2026, minutes: 10 * HOUR, completed: 0, games: [], platinums: 0 },
    ]);
    expect(stats.hoursSince).toEqual({
      day: "2026-03-14",
      providers: ["steam"],
      notedBefore: false,
    });

    await ok("playthroughs/add", {
      gameId: hades,
      platform: null,
      startedOn: "2025-01-02",
      finishedOn: "2025-02-03",
      result: "completed",
      note: "",
    });
    const later = await overview();
    expect(later.years).toMatchObject([
      { year: 2026, minutes: 10 * HOUR, completed: 0 },
      { year: 2025, minutes: null, completed: 1, games: [{ gameId: hades }] },
    ]);
    expect(later.totals?.minutes).toBe(40 * HOUR);

    // Hours before the first snapshot can still come from notes of a game without imports.
    const celeste = addGame("Celeste");
    await setStatus(celeste, "playing");
    await note(celeste, "2026-01-05", HOUR);
    expect((await overview()).hoursSince.notedBefore).toBe(true);
  });

  it("put a night session on New Year's Eve into the year it began", async () => {
    const steam = addConnection();
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    const external = importGame(steam, hades, 10 * HOUR);
    snapshot(steam, external, "2025-12-31", 0, { takenAt: new Date("2025-12-31T12:00:00Z") });
    // Played 23:00 to 00:40, synced the next morning.
    snapshot(steam, external, "2025-12-31", 100, {
      takenAt: new Date("2026-01-01T04:00:00Z"),
      lastPlayedAt: new Date("2025-12-31T23:00:00Z"),
    });

    const stats = await overview();
    expect(stats.years).toMatchObject([{ year: 2025, minutes: 100 }]);
  });
});

describe("the overview", () => {
  it("counts every game, its hours and the completed ones, and the collection by status", async () => {
    const [a, b, c] = [addGame("A"), addGame("B"), addGame("C")];
    await setStatus(a, "completed");
    await setStatus(b, "completed");
    await setStatus(c, "want");
    await note(c, "2026-11-01", 45);

    const stats = await overview();
    expect(stats.totals).toEqual({ minutes: 45, games: 3, completed: 2 });
    expect(stats.collection).toEqual([
      { status: "completed", count: 2 },
      { status: "want", count: 1 },
    ]);
    expect(stats.failed).toEqual([]);
  });

  it("leaves games marked completed in bulk out of the year, but not out of the totals", async () => {
    const ids = Array.from({ length: 100 }, (_, index) => addGame(`Game ${String(index)}`));
    server.db
      .insert(libraryEntry)
      .values(
        ids.map((gameId) => ({
          id: randomUUIDv7(),
          userId: adminId,
          gameId,
          status: "unsorted" as const,
          addedAt: clock,
          updatedAt: clock,
        })),
      )
      .run();
    const finished = addGame("Finished");
    await setStatus(finished, "playing");
    await setStatus(finished, "completed");

    const before = await overview();
    expect(before.years).toMatchObject([{ year: 2026, completed: 1 }]);
    expect(before.totals?.completed).toBe(1);

    await ok("library/bulk/status", {
      selection: { filter: { status: "unsorted" } },
      status: "completed",
    });
    const after = await overview();
    expect(after.years).toMatchObject([{ year: 2026, completed: 1 }]);
    expect(after.totals?.completed).toBe(101);
    expect(after.collection).toEqual([{ status: "completed", count: 101 }]);
  });

  it("splits hours between genres without indie, the rest last, adding up to 100", async () => {
    const rpg = addGame("RPG", ["role-playing-rpg", "adventure", "indie"]);
    const indie = addGame("Indie", ["indie"]);
    for (const id of [rpg, indie]) await setStatus(id, "playing");
    await note(rpg, "2026-11-01", 5 * HOUR);
    await note(rpg, "2026-11-02", 5 * HOUR);
    await note(indie, "2026-11-01", 200);

    const { genres } = await overview();
    expect(genres).toEqual([
      { genre: "adventure", minutes: 5 * HOUR, share: 38 },
      { genre: "role-playing-rpg", minutes: 5 * HOUR, share: 37 },
      { genre: null, minutes: 200, share: 25 },
    ]);
  });

  it("puts Steam hours on the PC, a PS5 set's on the PS5, and a note without one last", async () => {
    const steam = addConnection("steam");
    const psn = addConnection("psn");
    const [pc, ps5, other] = [addGame("PC"), addGame("PS5"), addGame("Other")];
    for (const id of [pc, ps5, other]) await setStatus(id, "playing");
    importGame(steam, pc, 10 * HOUR);
    trophySet(psn, importGame(psn, ps5, 20 * HOUR), "NPWR1", "PS5");
    await note(other, "2026-11-01", 5 * HOUR);

    const { platforms } = await overview();
    expect(platforms).toEqual([
      { platform: "ps5", name: "PlayStation 5", minutes: 20 * HOUR, share: 57 },
      { platform: "win", name: "PC (Microsoft Windows)", minutes: 10 * HOUR, share: 29 },
      { platform: null, name: null, minutes: 5 * HOUR, share: 14 },
    ]);
  });

  it("lists a year with only trophies, and counts platinums by the day they came", async () => {
    const psn = addConnection("psn");
    const gta = addGame("GTA");
    await setStatus(gta, "want");
    trophySet(psn, importGame(psn, gta, 0), "NPWR2", "PS4", [
      { id: "1", at: "2019-05-01T10:00:00Z" },
      { id: "2", at: "2019-05-02T10:00:00Z", type: "platinum" },
    ]);

    const { years } = await overview();
    expect(years).toEqual([{ year: 2019, minutes: null, completed: 0, games: [], platinums: 1 }]);
  });

  it("is empty for someone with no games", async () => {
    const stats = await overview();
    expect(stats).toEqual({
      totals: { minutes: 0, games: 0, completed: 0 },
      collection: [],
      years: [],
      topGames: [],
      genres: [],
      platforms: [],
      hoursSince: { day: null, providers: [], notedBefore: false },
      failed: [],
    });
  });

  it("keeps the other blocks when one fails", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    server.db.$client.exec("drop table achievement_earned");

    const stats = await overview();
    expect(stats.failed).toEqual(["years"]);
    expect(stats.years).toBeNull();
    expect(stats.totals).toMatchObject({ games: 1 });
  });

  it("fails only the years when the first snapshot cannot be read", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    buildChanges();
    server.db.$client.exec("drop table playtime_snapshot");

    const stats = await ok<StatsOverview>("stats?language=en", undefined, cookie);
    expect(stats.failed).toEqual(["years"]);
    expect(stats.totals).toMatchObject({ games: 1 });
    expect(stats.hoursSince).toEqual({ day: null, providers: [], notedBefore: false });
  });

  it("shows nobody else's games", async () => {
    const hades = addGame("Hades");
    await setStatus(hades, "completed");
    await note(hades, "2026-11-01", HOUR);
    const member = await server.createMember(cookie);

    const theirs = await overview(member.cookie);
    expect(theirs.totals).toEqual({ minutes: 0, games: 0, completed: 0 });
    expect(theirs.years).toEqual([]);
  });

  it("answers within a second for 800 games and a year of twice-daily syncs", async () => {
    const steam = addConnection();
    const sqlite = server.db.$client;
    const days = 365;
    const start = Date.parse("2025-11-13T00:00:00Z");
    sqlite.transaction(() => {
      const addGameRow = sqlite.prepare(
        "insert into game (id, name, genres, platforms, igdb_url, fetched_at) values (?, ?, '[\"shooter\"]', '[]', '', 0)",
      );
      const addEntry = sqlite.prepare(
        "insert into library_entry (id, user_id, game_id, status, added_at, updated_at) values (?, ?, ?, 'playing', 0, 0)",
      );
      const addItem = sqlite.prepare(
        "insert into import_item (id, connection_id, external_id, name, minutes, state, game_id) values (?, ?, ?, '', ?, 'matched', ?)",
      );
      const addSnapshot = sqlite.prepare(
        "insert into playtime_snapshot (connection_id, external_id, date, minutes, taken_at) values (?, ?, ?, ?, ?)",
      );
      for (let index = 0; index < 800; index++) {
        const id = randomUUIDv7();
        const external = `g${String(index)}`;
        addGameRow.run(id, `Game ${String(index)}`);
        addEntry.run(randomUUIDv7(), adminId, id);
        addItem.run(randomUUIDv7(), steam, external, 10_000, id);
        let minutes = 0;
        for (let sync = 0; sync < days * 2; sync++) {
          const takenAt = start + sync * 12 * 3_600_000;
          // Each game is played now and then: one sync in thirty brings an hour.
          if ((sync + index) % 30 === 0) minutes += 60;
          addSnapshot.run(
            steam,
            external,
            new Date(takenAt).toISOString().slice(0, 10),
            minutes,
            takenAt,
          );
        }
      }
    })();

    buildChanges();
    const started = performance.now();
    const stats = await ok<StatsOverview>("stats?language=en");
    const took = performance.now() - started;
    expect(stats.failed).toEqual([]);
    expect(stats.totals?.games).toBe(800);
    expect(took).toBeLessThan(1000);
  }, 60_000);
});

describe("a year", () => {
  it("is empty when nothing happened in it, and keeps the tabs", async () => {
    const celeste = addGame("Celeste");
    await setStatus(celeste, "playing");
    await note(celeste, "2026-03-01", HOUR);

    const page = await yearPage(1990);
    expect(page).toMatchObject({
      year: 1990,
      hero: null,
      totals: { minutes: 0, games: 0, completed: 0, platinums: 0, earned: 0 },
      topGames: [],
      genres: [],
      platforms: [],
      achievements: { highlights: [], trophies: 0, steam: 0 },
      years: [2026],
      failed: [],
    });
    expect(page.months).toHaveLength(12);
    expect(page.months?.every(({ minutes, runs }) => minutes === 0 && runs.length === 0)).toBe(
      true,
    );
  });

  it("refuses what is not a year", async () => {
    const response = await server.request("/api/stats/year?year=abc&language=en", { cookie });
    expect(response.status).toBe(400);
  });

  it("frames the game with the most hours that has a picture", async () => {
    const most = addGame("Most", [], null);
    const next = addGame("Next", [], "bg-next");
    const least = addGame("Least", [], "bg-least");
    for (const id of [most, next, least]) await setStatus(id, "playing");
    await note(most, "2026-04-01", 10 * HOUR);
    await note(next, "2026-04-02", 5 * HOUR);
    await note(least, "2026-04-03", HOUR);

    const page = await yearPage(2026);
    expect(page.hero).toEqual({
      game: expect.objectContaining({ gameId: next }) as unknown,
      backgroundUrl: "/api/images/backgrounds/bg-next",
      minutes: 5 * HOUR,
    });
    // The list of the year still leads with the game with the most hours.
    expect(page.topGames?.map(({ game: { gameId } }) => gameId)).toEqual([most, next, least]);
    expect(page.totals).toMatchObject({ minutes: 16 * HOUR, games: 3 });
  });

  it("frames the last game completed when the year has no hours", async () => {
    const first = addGame("First", [], "bg-first");
    const last = addGame("Last", [], "bg-last");
    const dropped = addGame("Dropped", [], "bg-dropped");
    for (const id of [first, last, dropped]) await setStatus(id, "playing");
    await finish(first, "2025-02-01");
    await finish(last, "2025-06-01");
    await finish(dropped, "2025-09-01", "dropped");

    const page = await yearPage(2025);
    expect(page.hero).toMatchObject({ game: { gameId: last }, minutes: null });
    expect(page.totals).toEqual({ minutes: 0, games: 0, completed: 2, platinums: 0, earned: 0 });
  });

  it("frames the last platinum of a year with only trophies, and lists it", async () => {
    const psn = addConnection("psn");
    const gta = addGame("GTA", [], "bg-gta");
    const ratchet = addGame("Ratchet", [], "bg-ratchet");
    await setStatus(gta, "want");
    await setStatus(ratchet, "want");
    trophySet(psn, importGame(psn, gta, 0), "NPWR1", "PS4", [
      { id: "1", at: "2019-03-01T10:00:00Z" },
      { id: "2", at: "2019-03-02T10:00:00Z", type: "platinum" },
    ]);
    trophySet(psn, importGame(psn, ratchet, 0), "NPWR2", "PS4", [
      { id: "3", at: "2019-08-01T10:00:00Z", type: "platinum" },
    ]);

    const page = await yearPage(2019);
    expect(page.hero?.game.gameId).toBe(ratchet);
    expect(page.totals).toMatchObject({ completed: 0, platinums: 2, earned: 3 });
    expect(page.achievements).toEqual({
      highlights: [
        {
          game: expect.objectContaining({ gameId: gta }) as unknown,
          kind: "platinum",
          date: "2019-03-02",
        },
        {
          game: expect.objectContaining({ gameId: ratchet }) as unknown,
          kind: "platinum",
          date: "2019-08-01",
        },
      ],
      trophies: 3,
      steam: 0,
    });
  });

  it("has no frame when nothing of the year has a picture", async () => {
    const plain = addGame("Plain");
    await setStatus(plain, "playing");
    await note(plain, "2026-04-01", HOUR);
    expect((await yearPage(2026)).hero).toBeNull();
  });

  it("puts a night session on New Year's Eve into December", async () => {
    const steam = addConnection();
    const hades = addGame("Hades");
    await setStatus(hades, "playing");
    const external = importGame(steam, hades, 10 * HOUR);
    snapshot(steam, external, "2025-12-31", 0, { takenAt: new Date("2025-12-31T12:00:00Z") });
    snapshot(steam, external, "2025-12-31", 100, {
      takenAt: new Date("2026-01-01T04:00:00Z"),
      lastPlayedAt: new Date("2025-12-31T23:00:00Z"),
    });

    const page = await yearPage(2025);
    expect(page.months?.[11]).toMatchObject({ minutes: 100, game: { gameId: hades } });
    expect((await yearPage(2026)).months?.[0]?.minutes).toBe(0);
  });

  it("gives each month its hours, its game with the most, and the playthroughs that ended", async () => {
    const elden = addGame("Elden Ring", ["role-playing-rpg"]);
    const hades = addGame("Hades", ["indie"]);
    const witcher = addGame("Witcher");
    const sorted = addGame("Sorted");
    for (const id of [elden, hades, witcher]) await setStatus(id, "playing");
    await note(elden, "2026-04-03", 3 * HOUR, "win");
    await note(hades, "2026-04-04", 2 * HOUR, "ps5");
    await note(hades, "2026-05-04", HOUR);
    await finish(elden, "2026-04-12");
    await finish(witcher, "2026-09-20", "dropped");
    // A status alone, as sorting an import gives, is no playthrough.
    await setStatus(sorted, "completed");

    const { months, genres, platforms } = await yearPage(2026);
    expect(months?.[3]).toEqual({
      minutes: 5 * HOUR,
      game: expect.objectContaining({ gameId: elden }) as unknown,
      runs: [
        {
          game: expect.objectContaining({ gameId: elden }) as unknown,
          date: "2026-04-12",
          result: "completed",
        },
      ],
    });
    expect(months?.[4]).toMatchObject({ minutes: HOUR, game: { gameId: hades }, runs: [] });
    expect(months?.[8]?.runs).toMatchObject([{ game: { gameId: witcher }, result: "dropped" }]);
    expect(
      months?.flatMap(({ runs }) => runs).some(({ game: { gameId } }) => gameId === sorted),
    ).toBe(false);
    expect(genres).toEqual([
      { genre: "role-playing-rpg", minutes: 3 * HOUR, share: 50 },
      { genre: null, minutes: 3 * HOUR, share: 50 },
    ]);
    expect(platforms).toMatchObject([
      { platform: "win", minutes: 3 * HOUR },
      { platform: "ps5", minutes: 2 * HOUR },
      { platform: null, minutes: HOUR },
    ]);
  });

  it("counts trophies and whole sets by the person's day", async () => {
    await ok("connections/time-zone", { timeZone: "Europe/Kyiv" });
    const psn = addConnection("psn");
    const astro = addGame("Astro");
    await setStatus(astro, "playing");
    const external = importGame(psn, astro, 0);
    // 23:30 UTC on New Year's Eve is already 2026 in Kyiv.
    trophySet(psn, external, "NPWR3", "PS5", [
      { id: "1", at: "2025-12-30T10:00:00Z" },
      { id: "2", at: "2025-12-31T23:30:00Z" },
    ]);
    server.db.$client.exec("update achievement_summary set earned = 2, total = 2");

    const last = await yearPage(2025);
    expect(last.achievements).toEqual({ highlights: [], trophies: 1, steam: 0 });
    const next = await yearPage(2026);
    expect(next.achievements).toEqual({
      highlights: [
        {
          game: expect.objectContaining({ gameId: astro }) as unknown,
          kind: "complete",
          date: "2026-01-01",
        },
      ],
      trophies: 1,
      steam: 0,
    });
    expect(next.years).toEqual([2026, 2025]);
  });

  it("keeps the other blocks when one fails", async () => {
    const hades = addGame("Hades", [], "bg");
    await setStatus(hades, "playing");
    await note(hades, "2026-04-01", HOUR);
    server.db.$client.exec("drop table achievement_earned");

    const page = await yearPage(2026);
    expect(page.failed).toEqual(["totals", "achievements", "years"]);
    expect(page.hero?.game.gameId).toBe(hades);
    expect(page.achievements).toBeNull();
    expect(page.topGames).toMatchObject([{ minutes: HOUR }]);
    expect(page.months?.[3]?.minutes).toBe(HOUR);
  });

  it("shows nobody else's games", async () => {
    const hades = addGame("Hades", [], "bg");
    await setStatus(hades, "completed");
    await note(hades, "2026-11-01", HOUR);
    await finish(hades, "2026-11-01");
    const member = await server.createMember(cookie);

    const theirs = await yearPage(2026, member.cookie);
    expect(theirs).toMatchObject({ hero: null, topGames: [], years: [] });
    expect(theirs.totals).toMatchObject({ minutes: 0, completed: 0 });
  });
});
