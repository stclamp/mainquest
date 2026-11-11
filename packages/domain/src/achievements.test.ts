import { describe, expect, it } from "vitest";
import { achievementListCost, isListStale, listsToLoad, steamListsToLoad } from "./achievements.js";

describe("achievementListCost", () => {
  it("asks only for what the person earned once the descriptions are known", () => {
    expect(achievementListCost(false, true)).toBe(1);
  });

  it("asks for the descriptions in both languages first", () => {
    expect(achievementListCost(true, false)).toBe(3);
  });

  it("asks for the names of the expansions in both languages too", () => {
    expect(achievementListCost(true, true)).toBe(5);
  });
});

describe("isListStale", () => {
  it("is stale when never loaded", () => {
    expect(
      isListStale({
        sourceUpdatedAt: "2026-11-10T00:00:00Z",
        loaded: false,
        loadedUpdatedAt: null,
      }),
    ).toBe(true);
  });

  it("is fresh once loaded, even when the service gives no date", () => {
    expect(isListStale({ sourceUpdatedAt: null, loaded: true, loadedUpdatedAt: null })).toBe(false);
  });

  it("is fresh when nothing was earned since", () => {
    const at = "2026-11-10T00:00:00Z";
    expect(isListStale({ sourceUpdatedAt: at, loaded: true, loadedUpdatedAt: at })).toBe(false);
  });

  it("is stale once the service reports a change", () => {
    expect(
      isListStale({
        sourceUpdatedAt: "2026-11-11T00:00:00Z",
        loaded: true,
        loadedUpdatedAt: "2026-11-10T00:00:00Z",
      }),
    ).toBe(true);
  });
});

describe("listsToLoad", () => {
  it("leaves out fresh lists and puts the most recently played first", () => {
    const lists = [
      {
        setId: "old",
        sourceUpdatedAt: "2025-01-01T00:00:00Z",
        loaded: false,
        loadedUpdatedAt: null,
      },
      {
        setId: "fresh",
        sourceUpdatedAt: "2026-11-01T00:00:00Z",
        loaded: true,
        loadedUpdatedAt: "2026-11-01T00:00:00Z",
      },
      {
        setId: "new",
        sourceUpdatedAt: "2026-11-10T00:00:00Z",
        loaded: false,
        loadedUpdatedAt: null,
      },
      { setId: "unknown", sourceUpdatedAt: null, loaded: false, loadedUpdatedAt: null },
    ];
    expect(listsToLoad(lists).map(({ setId }) => setId)).toEqual(["new", "old", "unknown"]);
  });
});

describe("steamListsToLoad", () => {
  const list = (setId: string, counts: string, loadedCounts: string | null, playedAt?: string) => ({
    setId,
    sourceUpdatedAt: counts,
    loaded: loadedCounts !== null,
    loadedUpdatedAt: loadedCounts,
    lastPlayedAt: playedAt === undefined ? null : new Date(playedAt),
  });

  it("loads lists whose counts changed, the most recently played first", () => {
    const lists = [
      list("never-played", "0/10", null),
      list("same", "5/10", "5/10", "2026-11-10T00:00:00Z"),
      list("old", "3/20", "2/20", "2025-01-01T00:00:00Z"),
      list("recent", "1/76", null, "2026-11-09T00:00:00Z"),
    ];

    expect(steamListsToLoad(lists).map(({ setId }) => setId)).toEqual([
      "recent",
      "old",
      "never-played",
    ]);
  });
});
