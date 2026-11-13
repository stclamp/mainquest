import { describe, expect, it } from "vitest";
import {
  dailyPlay,
  defaultPlatform,
  orderPlaythroughs,
  planPlaythroughStep,
  playthroughDays,
} from "./diary.js";
import type { PlaythroughState } from "./diary.js";

describe("dailyPlay", () => {
  it("gives the minutes between neighbouring snapshots to the later day", () => {
    expect(
      dailyPlay([
        { date: "2026-11-12", minutes: 100 },
        { date: "2026-11-10", minutes: 40 },
        { date: "2026-11-11", minutes: 40 },
      ]),
    ).toEqual([{ date: "2026-11-12", minutes: 60 }]);
  });

  it("folds a missed day into the next snapshot", () => {
    expect(
      dailyPlay([
        { date: "2026-11-10", minutes: 0 },
        { date: "2026-11-13", minutes: 90 },
      ]),
    ).toEqual([{ date: "2026-11-13", minutes: 90 }]);
  });

  it("gives nothing for the first snapshot or a total that went down", () => {
    expect(dailyPlay([{ date: "2026-11-10", minutes: 500 }])).toEqual([]);
    expect(
      dailyPlay([
        { date: "2026-11-10", minutes: 500 },
        { date: "2026-11-11", minutes: 450 },
      ]),
    ).toEqual([]);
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
    const openedToday = { ...running, startedOn: today, autoOn: today };
    expect(planPlaythroughStep("want", [openedToday], today)).toEqual({ kind: "delete", id: "p1" });
    expect(planPlaythroughStep("want", [running], today)).toEqual({ kind: "none" });
  });

  it("reopens a playthrough a status closed today instead of starting a second one", () => {
    const closedToday: PlaythroughState = {
      id: "p1",
      result: "completed",
      startedOn: "2026-11-01",
      finishedOn: today,
      autoOn: today,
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
    };
    expect(planPlaythroughStep("want", [reopened], today)).toEqual({ kind: "none" });
  });

  it("starts a new one once the person edited the closed playthrough", () => {
    const edited: PlaythroughState = {
      id: "p1",
      result: "completed",
      startedOn: "2026-11-01",
      finishedOn: today,
      autoOn: null,
    };
    expect(planPlaythroughStep("playing", [edited], today)).toEqual({ kind: "open" });
  });
});

describe("defaultPlatform", () => {
  it("is the PC for a game from Steam", () => {
    expect(defaultPlatform([{ provider: "steam" }])).toBe("win");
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
