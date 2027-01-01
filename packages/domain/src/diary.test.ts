import { describe, expect, it } from "vitest";
import {
  dailyPlay,
  defaultPlatform,
  orderPlaythroughs,
  planPlaythroughStep,
  playthroughStart,
  startedSince,
  playDay,
  snapshotDay,
  playthroughDays,
} from "./diary.js";
import type { PlaythroughState } from "./diary.js";

describe("dailyPlay", () => {
  // Nightly syncs at 04:00 UTC, each closing the evening before.
  const night = (day: string, minutes: number) => ({
    date: day,
    minutes,
    takenAt: new Date(`${day}T04:00:00Z`),
  });

  it("gives the minutes between neighbouring snapshots to the evening the later one closes", () => {
    expect(
      dailyPlay([night("2026-11-12", 100), night("2026-11-10", 40), night("2026-11-11", 40)]),
    ).toEqual([{ date: "2026-11-11", minutes: 60 }]);
  });

  it("keeps two syncs of one day apart", () => {
    const afternoon = {
      date: "2026-11-11",
      minutes: 160,
      takenAt: new Date("2026-11-11T15:00:00Z"),
    };
    expect(dailyPlay([night("2026-11-11", 40), night("2026-11-12", 200), afternoon])).toEqual([
      { date: "2026-11-11", minutes: 120 },
      { date: "2026-11-11", minutes: 40 },
    ]);
  });

  it("gives nothing for the first snapshot or a total that went down", () => {
    expect(dailyPlay([night("2026-11-10", 500)])).toEqual([]);
    expect(dailyPlay([night("2026-11-10", 500), night("2026-11-11", 450)])).toEqual([]);
  });
});

describe("snapshotDay", () => {
  const kyiv = "Europe/Kyiv";

  it("files a morning snapshot under the evening before, whatever clock the server keeps", () => {
    // 04:00 in UTC, the server's nightly sync: 06:00 in Kyiv.
    expect(snapshotDay(new Date("2026-11-13T04:00:05Z"), kyiv)).toBe("2026-11-12");
    expect(snapshotDay(new Date("2026-11-13T02:00:05Z"), kyiv)).toBe("2026-11-12");
  });

  it("files an afternoon snapshot under its own day", () => {
    expect(snapshotDay(new Date("2026-11-13T13:00:00Z"), kyiv)).toBe("2026-11-13");
  });
});

describe("playDay", () => {
  const kyiv = "Europe/Kyiv";
  const night = new Date("2026-11-13T04:00:05Z");

  it("gives a session ended after midnight to the evening before", () => {
    const before = { date: "2026-11-11", minutes: 2320, takenAt: new Date("2026-11-12T04:00:05Z") };
    const after = {
      date: "2026-11-12",
      minutes: 2639,
      takenAt: night,
      lastPlayedAt: new Date("2026-11-12T22:23:49Z"),
    };
    expect(playDay(before, after, kyiv)).toBe("2026-11-12");
  });

  it("puts a missed day's play on the day the game was last started", () => {
    const before = { date: "2026-11-10", minutes: 2320, takenAt: new Date("2026-11-11T04:00:05Z") };
    const after = {
      date: "2026-11-14",
      minutes: 2639,
      takenAt: new Date("2026-11-15T04:00:05Z"),
      lastPlayedAt: new Date("2026-11-12T19:00:00Z"),
    };
    expect(playDay(before, after, kyiv)).toBe("2026-11-12");
  });

  it("keeps a morning session synced by hand apart from the night before", () => {
    // Played the evening of the 12th, synced at night; played again in the morning, synced at 10:00.
    const nightly = { date: "2026-11-12", minutes: 300, takenAt: night };
    const morning = {
      date: "2026-11-12",
      minutes: 330,
      takenAt: new Date("2026-11-13T08:00:00Z"),
      lastPlayedAt: new Date("2026-11-13T07:30:00Z"),
    };
    expect(playDay(nightly, morning, kyiv)).toBe("2026-11-13");
  });

  it("keeps play synced by hand in the afternoon on that day", () => {
    const before = { date: "2026-11-12", minutes: 100, takenAt: night };
    const after = {
      date: "2026-11-13",
      minutes: 160,
      takenAt: new Date("2026-11-13T13:00:00Z"),
      lastPlayedAt: new Date("2026-11-13T11:30:00Z"),
    };
    expect(playDay(before, after, kyiv)).toBe("2026-11-13");
  });

  it("doesn't take the moment of the sync itself for a start", () => {
    const before = { date: "2026-11-11", minutes: 100, takenAt: new Date("2026-11-12T04:00:05Z") };
    const after = { date: "2026-11-12", minutes: 160, takenAt: night, lastPlayedAt: night };
    expect(playDay(before, after, kyiv)).toBe("2026-11-12");
  });

  it("files play without a last start under the day the later snapshot tells of", () => {
    const before = { date: "2026-11-11", minutes: 100, takenAt: new Date("2026-11-12T04:00:05Z") };
    const after = { date: "2026-11-12", minutes: 160, takenAt: night, lastPlayedAt: null };
    expect(playDay(before, after, kyiv)).toBe("2026-11-12");
  });

  it("ignores a start from before the earlier snapshot", () => {
    const before = { date: "2026-11-11", minutes: 100, takenAt: new Date("2026-11-12T04:00:05Z") };
    const after = {
      date: "2026-11-12",
      minutes: 160,
      takenAt: night,
      lastPlayedAt: new Date("2026-11-01T18:00:00Z"),
    };
    expect(playDay(before, after, kyiv)).toBe("2026-11-12");
  });
});

describe("orderPlaythroughs", () => {
  const at = (ms: number) => new Date(ms);

  it("puts dated playthroughs first, by start, then undated ones as entered", () => {
    const rows = [
      { id: "c", startedOn: null, createdAt: at(1) },
      { id: "b", startedOn: "2026-11-12", createdAt: at(2) },
      { id: "a", startedOn: "2024-03-02", createdAt: at(3) },
      { id: "d", startedOn: null, createdAt: at(4) },
    ];
    expect(orderPlaythroughs(rows).map(({ id }) => id)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("planPlaythroughStep", () => {
  const today = "2026-11-13";
  const running: PlaythroughState = {
    id: "p1",
    result: "playing",
    startedOn: "2026-11-01",
    finishedOn: null,
    autoOn: "2026-11-01",
    createdOn: "2026-11-01",
  };

  it("opens a playthrough when nothing runs", () => {
    expect(planPlaythroughStep("playing", [], today)).toEqual({ kind: "open" });
  });

  it("leaves a running playthrough as it is on playing", () => {
    expect(planPlaythroughStep("playing", [running], today)).toEqual({ kind: "none" });
  });

  it("closes the running playthrough with the status as its result", () => {
    expect(planPlaythroughStep("completed", [running], today)).toEqual({
      kind: "close",
      id: "p1",
      result: "completed",
    });
    expect(planPlaythroughStep("dropped", [running], today)).toEqual({
      kind: "close",
      id: "p1",
      result: "dropped",
    });
  });

  it("records a completion with no running playthrough on its own", () => {
    expect(planPlaythroughStep("completed", [], today)).toEqual({ kind: "record" });
  });

  it("takes back a playthrough opened today when the status goes to want", () => {
    const openedToday = { ...running, startedOn: today, autoOn: today, createdOn: today };
    expect(planPlaythroughStep("want", [openedToday], today)).toEqual({ kind: "delete", id: "p1" });
    // A status opens a playthrough from the first day of the week's play.
    const fromYesterday = { ...openedToday, startedOn: "2026-11-12" };
    expect(planPlaythroughStep("want", [fromYesterday], today)).toEqual({
      kind: "delete",
      id: "p1",
    });
    expect(planPlaythroughStep("want", [running], today)).toEqual({ kind: "none" });
  });

  it("reopens a playthrough a status closed today instead of starting a second one", () => {
    const closedToday: PlaythroughState = {
      id: "p1",
      result: "completed",
      startedOn: "2026-11-01",
      finishedOn: today,
      autoOn: today,
      createdOn: "2026-11-01",
    };
    expect(planPlaythroughStep("playing", [closedToday], today)).toEqual({
      kind: "reopen",
      id: "p1",
    });
    const closedBefore = { ...closedToday, finishedOn: "2026-11-12", autoOn: "2026-11-12" };
    expect(planPlaythroughStep("playing", [closedBefore], today)).toEqual({ kind: "open" });
  });

  it("keeps a long playthrough a status reopened today when it then goes to want", () => {
    const reopened: PlaythroughState = {
      id: "p1",
      result: "playing",
      startedOn: "2026-11-01",
      finishedOn: null,
      autoOn: today,
      createdOn: "2026-11-01",
    };
    expect(planPlaythroughStep("want", [reopened], today)).toEqual({ kind: "none" });
  });

  it("keeps a playthrough the person entered today with an earlier start", () => {
    const entered: PlaythroughState = {
      id: "p1",
      result: "playing",
      startedOn: "2026-10-01",
      finishedOn: null,
      autoOn: today,
      createdOn: today,
    };
    expect(planPlaythroughStep("want", [entered], today)).toEqual({ kind: "none" });
  });

  it("starts a new one once the person edited the closed playthrough", () => {
    const edited: PlaythroughState = {
      id: "p1",
      result: "completed",
      startedOn: "2026-11-01",
      finishedOn: today,
      autoOn: null,
      createdOn: "2026-11-01",
    };
    expect(planPlaythroughStep("playing", [edited], today)).toEqual({ kind: "open" });
  });
});

describe("playthroughStart", () => {
  const today = "2026-11-16";

  it("is today with no play before it", () => {
    expect(playthroughStart(today, [], [])).toBe(today);
  });

  it("is the first day of play in the week up to today", () => {
    expect(playthroughStart(today, ["2026-11-15", "2026-11-12", today], [])).toBe("2026-11-12");
    expect(playthroughStart(today, ["2026-11-10"], [])).toBe("2026-11-10");
  });

  it("leaves out play from before the week", () => {
    expect(playthroughStart(today, ["2026-11-09", "2026-11-14"], [])).toBe("2026-11-14");
    expect(playthroughStart(today, ["2021-03-01"], [])).toBe(today);
  });

  it("leaves out play up to the day the last playthrough ended", () => {
    expect(
      playthroughStart(
        today,
        ["2026-11-12", "2026-11-14"],
        [{ finishedOn: "2026-11-12" }, { finishedOn: null }],
      ),
    ).toBe("2026-11-14");
    expect(playthroughStart(today, ["2026-11-12"], [{ finishedOn: "2026-11-13" }])).toBe(today);
  });
});

describe("startedSince", () => {
  const previousAt = new Date("2026-11-15T02:00:00Z");

  it("holds for hours from a start after the sync before", () => {
    expect(
      startedSince({ minutes: 81, lastPlayedAt: new Date("2026-11-15T19:30:00Z") }, previousAt),
    ).toBe(true);
  });

  it("does not hold with no hours, no start, or a start from before", () => {
    expect(
      startedSince({ minutes: 0, lastPlayedAt: new Date("2026-11-15T19:30:00Z") }, previousAt),
    ).toBe(false);
    expect(startedSince({ minutes: 81, lastPlayedAt: null }, previousAt)).toBe(false);
    expect(
      startedSince({ minutes: 81, lastPlayedAt: new Date("2026-11-01T19:30:00Z") }, previousAt),
    ).toBe(false);
  });
});

describe("defaultPlatform", () => {
  it("is the PC for a game from Steam or Epic Games", () => {
    expect(defaultPlatform([{ provider: "steam" }])).toBe("win");
    expect(defaultPlatform([{ provider: "epic" }])).toBe("win");
    expect(defaultPlatform([{ provider: "epic" }, { provider: "steam" }])).toBe("win");
  });

  it("is the platform of the trophy set for a game from PlayStation", () => {
    expect(defaultPlatform([{ provider: "psn", platform: "PS5" }])).toBe("ps5");
    expect(defaultPlatform([{ provider: "psn", platform: "PS4" }])).toBe("ps4--1");
  });

  it("takes the console of a set shared with the PC version, and the PC for a PC-only set", () => {
    expect(defaultPlatform([{ provider: "psn", platform: "PS5,PSPC" }])).toBe("ps5");
    expect(defaultPlatform([{ provider: "psn", platform: "PSPC" }])).toBe("win");
  });

  it("is empty for a game from both, from neither, or a set of two consoles", () => {
    expect(
      defaultPlatform([{ provider: "steam" }, { provider: "psn", platform: "PS5" }]),
    ).toBeNull();
    expect(defaultPlatform([])).toBeNull();
    expect(defaultPlatform([{ provider: "psn", platform: "PS4,PS5" }])).toBeNull();
  });
});

describe("playthroughDays", () => {
  it("counts the start day as the first", () => {
    expect(playthroughDays("2024-03-02", "2024-03-19")).toBe(18);
    expect(playthroughDays("2026-11-13", "2026-11-13")).toBe(1);
  });
});
