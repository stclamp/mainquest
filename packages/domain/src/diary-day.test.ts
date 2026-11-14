import { describe, expect, it } from "vitest";
import { eventRank, groupDayByGame } from "./diary-day.js";

const game = (gameId: string) => ({ gameId });

describe("groupDayByGame", () => {
  it("puts the most played game first, then the one with the bigger news", () => {
    const groups = groupDayByGame([
      { kind: "playthroughStart", game: game("dredge") },
      { kind: "played", game: game("rdr"), minutes: 40 },
      { kind: "playthroughEnd", game: game("gta"), result: "completed" },
      { kind: "note", game: game("hades"), minutes: 90, counted: true },
      { kind: "imported" },
      { kind: "platinum", game: game("astro") },
    ]);

    expect(groups.map(({ gameId }) => gameId)).toEqual(["hades", "rdr", "astro", "gta", "dredge"]);
    expect(groups[0]).toMatchObject({ minutes: 90 });
  });

  it("leaves a note's minutes out where an import already counts the evening", () => {
    const [rdr] = groupDayByGame([
      { kind: "played", game: game("rdr"), minutes: 40 },
      { kind: "note", game: game("rdr"), minutes: 90, counted: false },
    ]);

    expect(rdr).toMatchObject({ minutes: 40, events: [{ kind: "played" }, { kind: "note" }] });
  });
});

describe("eventRank", () => {
  it("ranks a whole set over a finish, a finish over giving up, and that over a start", () => {
    const ranks = [
      { kind: "complete" },
      { kind: "status", status: "completed" },
      { kind: "playthroughEnd", result: "dropped" },
      { kind: "status", status: "playing" },
      { kind: "rated" },
    ].map(eventRank);

    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(ranks.length);
  });
});
