import { describe, expect, it } from "vitest";
import {
  chunk,
  isRecentlyPlayed,
  localDate,
  normalizeTitle,
  parseSteamProfile,
  pickExactTitle,
} from "./connections.js";

const STEAM_ID = "76561197960435530";

describe("parseSteamProfile", () => {
  it.each([
    `https://steamcommunity.com/profiles/${STEAM_ID}`,
    `https://steamcommunity.com/profiles/${STEAM_ID}/`,
    `steamcommunity.com/profiles/${STEAM_ID}`,
    `http://www.steamcommunity.com/profiles/${STEAM_ID}/?l=german`,
    STEAM_ID,
    `  ${STEAM_ID}  `,
  ])("reads the account number from %s", (input) => {
    expect(parseSteamProfile(input)).toEqual({ kind: "id", steamId: STEAM_ID });
  });

  it.each([
    "https://steamcommunity.com/id/robinwalker",
    "https://steamcommunity.com/id/robinwalker/",
    "steamcommunity.com/id/robinwalker#games",
    "robinwalker",
  ])("reads the custom name from %s", (input) => {
    expect(parseSteamProfile(input)).toEqual({ kind: "vanity", name: "robinwalker" });
  });

  it.each([
    "abc def",
    "",
    "a",
    "https://steamcommunity.com/profiles/robinwalker",
    "https://steamcommunity.com/id/",
    "https://example.com/id/robinwalker",
    "x".repeat(33),
  ])("refuses %j", (input) => {
    expect(parseSteamProfile(input)).toBeUndefined();
  });
});

describe("normalizeTitle", () => {
  it("drops the differences between a store name and a catalog name", () => {
    expect(normalizeTitle("Marvel’s Spider-Man™\n")).toBe(normalizeTitle("marvel's  spider-man"));
    expect(normalizeTitle("ＤＯＯＭ")).toBe("doom");
  });

  it("keeps real differences", () => {
    expect(normalizeTitle("Half-Life 2")).not.toBe(normalizeTitle("Half-Life 2: Episode One"));
  });
});

describe("pickExactTitle", () => {
  it("takes the one candidate with the same title", () => {
    const portal = { id: 1, name: "Portal 2" };
    expect(pickExactTitle("Portal 2™", [{ id: 2, name: "Portal" }, portal])).toBe(portal);
  });

  it("takes nothing when two candidates share the title", () => {
    expect(
      pickExactTitle("Doom", [
        { id: 1, name: "DOOM" },
        { id: 2, name: "Doom" },
      ]),
    ).toBeUndefined();
  });

  it("takes nothing for a title that is only similar", () => {
    expect(pickExactTitle("Half-Life: Source", [{ id: 1, name: "Half-Life" }])).toBeUndefined();
  });
});

describe("localDate", () => {
  it("counts the day where the person lives", () => {
    const lateEvening = new Date("2026-11-10T23:30:00Z");
    expect(localDate(lateEvening, "UTC")).toBe("2026-11-10");
    expect(localDate(lateEvening, "Europe/Kyiv")).toBe("2026-11-11");
    expect(localDate(lateEvening, "America/New_York")).toBe("2026-11-10");
  });
});

describe("chunk", () => {
  it("splits into portions with the rest last", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });
});

describe("isRecentlyPlayed", () => {
  const now = new Date("2026-11-10T12:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);

  it("shows an unsorted or wanted game started within two weeks", () => {
    for (const status of ["unsorted", "want"]) {
      const game = { lastPlayedAt: daysAgo(13), hintDismissedAt: null, status };
      expect(isRecentlyPlayed(game, now)).toBe(true);
    }
  });

  it("leaves out games with another status, never started or started long ago", () => {
    expect(
      isRecentlyPlayed({ lastPlayedAt: daysAgo(1), hintDismissedAt: null, status: "playing" }, now),
    ).toBe(false);
    expect(
      isRecentlyPlayed({ lastPlayedAt: null, hintDismissedAt: null, status: "unsorted" }, now),
    ).toBe(false);
    expect(
      isRecentlyPlayed(
        { lastPlayedAt: daysAgo(15), hintDismissedAt: null, status: "unsorted" },
        now,
      ),
    ).toBe(false);
  });

  it("stays hidden until the game is started again", () => {
    const hidden = { lastPlayedAt: daysAgo(3), hintDismissedAt: daysAgo(2), status: "unsorted" };
    expect(isRecentlyPlayed(hidden, now)).toBe(false);
    expect(isRecentlyPlayed({ ...hidden, lastPlayedAt: daysAgo(1) }, now)).toBe(true);
  });
});
