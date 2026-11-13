import { describe, expect, it } from "vitest";
import {
  durationMinutes,
  isNpssoRunningOut,
  mergePsnLibrary,
  nextPsnSyncAt,
  npssoExpiresAt,
  parsePsnId,
  trophySetPlatforms,
} from "./psn.js";
import type { PsnPlayedTitle, PsnTrophySet } from "./psn.js";

describe("parsePsnId", () => {
  it.each(["Kratos_77", "abc", "a-b_c", "  Player1  ", "A234567890123456"])("accepts %j", (id) => {
    expect(parsePsnId(id)).toBe(id.trim());
  });

  it.each(["a b", "ab", "1player", "_player", "A2345678901234567", "", "pläyer"])(
    "rejects %j",
    (id) => {
      expect(parsePsnId(id)).toBeUndefined();
    },
  );
});

describe("durationMinutes", () => {
  it.each([
    ["PT31H11M28S", 1871],
    ["PT228H56M33S", 13736],
    ["PT40M", 40],
    ["PT59S", 0],
    ["PT1H", 60],
    ["P1DT2H", 1560],
    ["PT0S", 0],
  ])("reads %s as %i minutes", (duration, minutes) => {
    expect(durationMinutes(duration)).toBe(minutes);
  });

  it("gives 0 for text that isn't a duration", () => {
    expect(durationMinutes("31 hours")).toBe(0);
  });
});

const counts = (bronze: number, silver: number, gold: number, platinum: number) => ({
  bronze,
  silver,
  gold,
  platinum,
});

const played = (overrides: Partial<PsnPlayedTitle>): PsnPlayedTitle => ({
  titleId: "PPSA00001_00",
  conceptId: "1",
  name: "Game",
  minutes: 0,
  lastPlayedAt: null,
  ...overrides,
});

const set = (overrides: Partial<PsnTrophySet>): PsnTrophySet => ({
  setId: "NPWR00001_00",
  name: "Game",
  platform: "PS5",
  service: "trophy2",
  version: "01.00",
  hasGroups: false,
  updatedAt: "2026-11-10T22:25:49Z",
  progress: 0,
  earned: counts(0, 0, 0, 0),
  defined: counts(10, 5, 2, 1),
  ...overrides,
});

describe("mergePsnLibrary", () => {
  it("adds up the PS4 and PS5 entries of one game", () => {
    const { games } = mergePsnLibrary(
      [
        played({ titleId: "CUSA1_00", minutes: 60, lastPlayedAt: new Date("2026-01-01") }),
        played({ titleId: "PPSA1_00", minutes: 30, lastPlayedAt: new Date("2026-03-01") }),
      ],
      [],
      new Map(),
    );
    expect(games).toEqual([
      {
        externalId: "concept:1",
        name: "Game",
        minutes: 90,
        lastPlayedAt: new Date("2026-03-01"),
        hasPlaytime: true,
      },
    ]);
  });

  it("puts a set with the game Sony links it to, whatever its name", () => {
    const { games, trophies } = mergePsnLibrary(
      [played({ conceptId: "7", name: "Death Stranding", minutes: 600 })],
      [
        set({
          setId: "NPWR21859_00",
          name: "DEATH STRANDING DIRECTOR'S CUT",
          progress: 46,
          earned: counts(15, 6, 1, 1),
          defined: counts(30, 15, 4, 1),
        }),
      ],
      new Map([["NPWR21859_00", "concept:7"]]),
    );
    expect(games).toHaveLength(1);
    expect(trophies).toEqual([
      {
        externalId: "concept:7",
        setId: "NPWR21859_00",
        name: "DEATH STRANDING DIRECTOR'S CUT",
        platform: "PS5",
        earned: 23,
        total: 50,
        progress: 46,
        platinum: true,
        service: "trophy2",
        version: "01.00",
        hasGroups: false,
        sourceUpdatedAt: "2026-11-10T22:25:49Z",
      },
    ]);
  });

  it("makes a game without hours of a set with no game, such as one from the PS3", () => {
    const { games, trophies } = mergePsnLibrary(
      [],
      [set({ setId: "NPWR00500_00", name: "Demon's Souls", platform: "PS3" })],
      new Map(),
    );
    expect(games).toEqual([
      {
        externalId: "trophy:NPWR00500_00",
        name: "Demon's Souls",
        minutes: 0,
        lastPlayedAt: null,
        hasPlaytime: false,
      },
    ]);
    expect(trophies[0]?.externalId).toBe("trophy:NPWR00500_00");
    expect(trophies[0]?.platinum).toBe(false);
  });

  it("keeps a set on its own when the game it was linked to is gone from the list", () => {
    const { games } = mergePsnLibrary([], [set({})], new Map([["NPWR00001_00", "concept:9"]]));
    expect(games.map(({ externalId }) => externalId)).toEqual(["trophy:NPWR00001_00"]);
  });

  it("gives a collection one game with a set per game in it", () => {
    const { games, trophies } = mergePsnLibrary(
      [played({ conceptId: "3", name: "Uncharted: The Nathan Drake Collection" })],
      [set({ setId: "NPWR1" }), set({ setId: "NPWR2" }), set({ setId: "NPWR3" })],
      new Map([
        ["NPWR1", "concept:3"],
        ["NPWR2", "concept:3"],
        ["NPWR3", "concept:3"],
      ]),
    );
    expect(games).toHaveLength(1);
    expect(trophies.map(({ externalId }) => externalId)).toEqual([
      "concept:3",
      "concept:3",
      "concept:3",
    ]);
  });
});

describe("nextPsnSyncAt", () => {
  const syncedAt = new Date("2026-11-11T14:20:00Z");

  it("waits a day after a sync", () => {
    expect(nextPsnSyncAt(syncedAt, new Date("2026-11-12T14:19:00Z"))).toEqual(
      new Date("2026-11-12T14:20:00Z"),
    );
  });

  it("allows a sync once the day is over, and before the first one", () => {
    expect(nextPsnSyncAt(syncedAt, new Date("2026-11-12T14:20:00Z"))).toBeUndefined();
    expect(nextPsnSyncAt(null, syncedAt)).toBeUndefined();
  });
});

describe("NPSSO lifetime", () => {
  const savedAt = new Date("2026-11-11T00:00:00Z");

  it("runs out 60 days after it was saved", () => {
    expect(npssoExpiresAt(savedAt)).toEqual(new Date("2027-01-10T00:00:00Z"));
  });

  it("warns 7 days ahead and after it ran out", () => {
    expect(isNpssoRunningOut(savedAt, new Date("2027-01-02T23:59:00Z"))).toBe(false);
    expect(isNpssoRunningOut(savedAt, new Date("2027-01-03T00:00:00Z"))).toBe(true);
    expect(isNpssoRunningOut(savedAt, new Date("2027-02-01T00:00:00Z"))).toBe(true);
  });
});

describe("trophySetPlatforms", () => {
  it("leaves out the PC of a set shared with a console", () => {
    expect(trophySetPlatforms("PS5,PSPC")).toEqual(["PS5"]);
    expect(trophySetPlatforms("PS4, PS5")).toEqual(["PS4", "PS5"]);
  });

  it("keeps the PC when it is the set's one platform", () => {
    expect(trophySetPlatforms("PSPC")).toEqual(["PSPC"]);
    expect(trophySetPlatforms("")).toEqual([]);
  });
});
