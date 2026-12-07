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
import type { StatsOverview } from "@mainquest/contracts";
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

function addGame(name: string, genres: string[] = []) {
  const id = randomUUIDv7();
  server.db
    .insert(game)
    .values({
      id,
      name,
      genres,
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
