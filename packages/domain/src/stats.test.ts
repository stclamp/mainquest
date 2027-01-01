import { describe, expect, it } from "vitest";
import { trackPlay } from "./diary.js";
import {
  monthOf,
  pickHero,
  setHighlights,
  countedPlay,
  gameMinutes,
  sourcePlatform,
  splitGenres,
  wholeShares,
  yearOf,
} from "./stats.js";

describe("gameMinutes", () => {
  it("takes the services' hours over the person's notes", () => {
    expect(gameMinutes(250 * 60, 120)).toBe(250 * 60);
  });

  it("falls back to the notes for a game the services report nothing for", () => {
    expect(gameMinutes(undefined, 180)).toBe(180);
    expect(gameMinutes(0, 180)).toBe(180);
    expect(gameMinutes(undefined, undefined)).toBe(0);
  });
});

describe("countedPlay", () => {
  it("keeps snapshots for imported games and notes for the rest", () => {
    const tracked = [{ gameId: "a", date: "2026-03-02", minutes: 60, platform: "win" }];
    const noted = [
      { gameId: "a", date: "2026-03-02", minutes: 120, platform: null },
      { gameId: "b", date: "2026-03-03", minutes: 90, platform: null },
    ];
    expect(countedPlay(tracked, noted, new Set(["a"]))).toEqual([
      tracked[0],
      { gameId: "b", date: "2026-03-03", minutes: 90, platform: null },
    ]);
  });
});

describe("yearOf", () => {
  it("reads the year of a day", () => {
    expect(yearOf("2025-12-31")).toBe(2025);
  });
});

describe("splitGenres", () => {
  it("splits a game's hours evenly between its genres, leaving indie out", () => {
    expect(
      splitGenres([{ minutes: 30 * 60, genres: ["role-playing-rpg", "adventure", "indie"] }]),
    ).toEqual([
      { genre: "adventure", minutes: 15 * 60 },
      { genre: "role-playing-rpg", minutes: 15 * 60 },
    ]);
  });

  it("puts a game with indie alone, or nothing, into the rest", () => {
    expect(
      splitGenres([
        { minutes: 60, genres: ["indie"] },
        { minutes: 30, genres: [] },
        { minutes: 120, genres: ["shooter"] },
      ]),
    ).toEqual([
      { genre: "shooter", minutes: 120 },
      { genre: null, minutes: 90 },
    ]);
  });

  it("names the five largest and gathers the others into the rest", () => {
    const genres = ["a", "b", "c", "d", "e", "f", "g"];
    const lines = splitGenres(
      genres.map((genre, index) => ({ minutes: 100 - index, genres: [genre] })),
    );
    expect(lines.map((line) => line.genre)).toEqual(["a", "b", "c", "d", "e", null]);
    expect(lines.at(-1)?.minutes).toBe(95 + 94);
  });

  it("skips games without hours", () => {
    expect(splitGenres([{ minutes: 0, genres: ["shooter"] }])).toEqual([]);
  });
});

describe("wholeShares", () => {
  it("adds up to exactly 100", () => {
    expect(wholeShares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholeShares([2, 1, 1, 1, 1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("gives zeros for nothing", () => {
    expect(wholeShares([0, 0])).toEqual([0, 0]);
  });
});

describe("sourcePlatform", () => {
  it("puts Steam and Epic Games on the PC and PlayStation on the console of its trophy set", () => {
    expect(sourcePlatform("steam", [])).toBe("win");
    expect(sourcePlatform("epic", [])).toBe("win");
    expect(sourcePlatform("psn", ["PS5"])).toBe("ps5");
    expect(sourcePlatform("psn", ["PS4"])).toBe("ps4--1");
    expect(sourcePlatform("psn", ["PSPC"])).toBe("win");
  });

  it("leaves PlayStation unknown without a set or with two consoles", () => {
    expect(sourcePlatform("psn", [])).toBeNull();
    expect(sourcePlatform("psn", ["PS4,PS5"])).toBeNull();
  });
});

describe("trackPlay", () => {
  const snapshot = (track: string, day: string, minutes: number) => ({
    track,
    date: day,
    minutes,
    takenAt: new Date(`${day}T04:00:00Z`),
  });

  it("measures each game against its own snapshots only", () => {
    const rows = [
      snapshot("steam:1", "2026-03-01", 100),
      snapshot("psn:1", "2026-03-01", 10),
      snapshot("steam:1", "2026-03-02", 160),
      snapshot("psn:1", "2026-03-02", 40),
    ];
    expect(
      trackPlay(rows, (row) => row.track, "UTC").map(({ row, date, minutes }) => ({
        track: row.track,
        date,
        minutes,
      })),
    ).toEqual([
      { track: "steam:1", date: "2026-03-01", minutes: 60 },
      { track: "psn:1", date: "2026-03-01", minutes: 30 },
    ]);
  });

  it("lends the game's latest start to its last snapshot when that kept none", () => {
    const rows = [
      snapshot("steam:1", "2026-03-01", 100),
      {
        ...snapshot("steam:1", "2026-03-05", 160),
        itemLastPlayedAt: new Date("2026-03-03T20:00:00Z"),
      },
    ];
    expect(trackPlay(rows, (row) => row.track, "UTC").map(({ date }) => date)).toEqual([
      "2026-03-03",
    ]);
  });
});

describe("monthOf", () => {
  it("counts months from zero", () => {
    expect(monthOf("2026-01-31")).toBe(0);
    expect(monthOf("2026-12-01")).toBe(11);
  });
});

describe("pickHero", () => {
  const game = (id: string, backgroundUrl: string | null) => ({ id, backgroundUrl });

  it("takes the first game with a picture, list by list", () => {
    expect(
      pickHero(
        () => [game("a", null), game("b", "/b")],
        () => [game("c", "/c")],
      )?.id,
    ).toBe("b");
    expect(
      pickHero(
        () => [game("a", null)],
        () => [],
        () => [game("p", "/p")],
      )?.id,
    ).toBe("p");
  });

  it("does not read a later list once an earlier one gives a game", () => {
    const unreadable = () => {
      throw new Error("not read");
    };
    expect(pickHero(() => [game("a", "/a")], unreadable)?.id).toBe("a");
  });

  it("gives none when nothing has a picture", () => {
    expect(
      pickHero(
        () => [game("a", null)],
        () => [],
      ),
    ).toBeNull();
  });
});

describe("setHighlights", () => {
  const at = (day: string) => new Date(`${day}T10:00:00Z`);
  const moment = (
    setKey: string,
    day: string,
    extra: Partial<Parameters<typeof setHighlights>[0][number]> = {},
  ) => ({
    setKey,
    gameId: `game-${setKey}`,
    earnedAt: at(day),
    platinum: false,
    setHasPlatinum: false,
    setComplete: false,
    ...extra,
  });

  it("marks a platinum on its day, and a whole set without one on its last trophy", () => {
    expect(
      setHighlights([
        moment("ps", "2026-05-24", { platinum: true, setHasPlatinum: true, setComplete: true }),
        moment("ps", "2026-07-01", { setHasPlatinum: true, setComplete: true }),
        moment("steam", "2026-03-01", { setComplete: true }),
        moment("steam", "2026-03-09", { setComplete: true }),
        moment("open", "2026-04-01"),
      ]),
    ).toEqual([
      { setKey: "steam", gameId: "game-steam", kind: "complete", at: at("2026-03-09") },
      { setKey: "ps", gameId: "game-ps", kind: "platinum", at: at("2026-05-24") },
    ]);
  });
});
