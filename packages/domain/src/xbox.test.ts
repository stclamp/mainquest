import { describe, expect, it } from "vitest";
import {
  importableTitles,
  isXbox360Title,
  parseGamertag,
  xboxSummaryKey,
  xboxUnlockTime,
} from "./xbox.js";
import type { XboxTitle } from "./xbox.js";

describe("parseGamertag", () => {
  it.each([
    ["MossyFern#4821", "MossyFern4821"],
    ["MossyFern4821", "MossyFern4821"],
    ["  Major Nelson  ", "Major Nelson"],
    ["A", "A"],
    ["ABCDEFGHIJKLMNO#1234", "ABCDEFGHIJKLMNO1234"],
  ])("reads %j as %j", (input, gamertag) => {
    expect(parseGamertag(input)).toBe(gamertag);
  });

  it.each(["a@b", "", "   ", "ABCDEFGHIJKLMNOP", "Name#12345", "Name#", "#1234", "Näme"])(
    "rejects %j",
    (input) => {
      expect(parseGamertag(input)).toBeUndefined();
    },
  );
});

const title = (devices: string[]): XboxTitle => ({
  titleId: devices.join("+"),
  name: "Game",
  devices,
  productId: null,
  lastPlayedAt: null,
  achievements: { currentAchievements: 0, currentGamerscore: 0, totalGamerscore: 0 },
});

describe("importableTitles", () => {
  it("leaves out games seen only through other PC launchers", () => {
    const kept = importableTitles([
      title(["Win32"]),
      title(["PC"]),
      title(["PC", "Win32"]),
      title(["XboxOne", "XboxSeries"]),
      title(["Xbox360", "XboxOne"]),
    ]);
    expect(kept.map(({ titleId }) => titleId)).toEqual([
      "PC",
      "PC+Win32",
      "XboxOne+XboxSeries",
      "Xbox360+XboxOne",
    ]);
  });

  it("tells Xbox 360 games apart", () => {
    expect(isXbox360Title(title(["Xbox360", "XboxOne", "XboxSeries"]))).toBe(true);
    expect(isXbox360Title(title(["XboxOne", "XboxSeries"]))).toBe(false);
  });
});

describe("xboxSummaryKey", () => {
  it("changes with an unlock and with new achievements", () => {
    const base = { currentAchievements: 14, currentGamerscore: 210, totalGamerscore: 1000 };
    expect(xboxSummaryKey(base)).toBe("14/210/1000");
    expect(xboxSummaryKey({ ...base, currentAchievements: 15 })).not.toBe(xboxSummaryKey(base));
    expect(xboxSummaryKey({ ...base, totalGamerscore: 1250 })).not.toBe(xboxSummaryKey(base));
  });
});

describe("xboxUnlockTime", () => {
  it("reads a date and drops the placeholder for an unknown one", () => {
    expect(xboxUnlockTime("2026-05-19T21:44:20.8930000Z")?.toISOString()).toBe(
      "2026-05-19T21:44:20.893Z",
    );
    expect(xboxUnlockTime("0001-01-01T00:00:00.0000000Z")).toBeNull();
    expect(xboxUnlockTime(undefined)).toBeNull();
    expect(xboxUnlockTime("soon")).toBeNull();
  });
});
