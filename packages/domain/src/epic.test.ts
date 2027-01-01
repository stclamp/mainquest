import { describe, expect, it } from "vitest";
import {
  isEpicGame,
  parseEpicSignIn,
  playedSinceSync,
  epicSetOwner,
  epicSummaryKey,
  parseEpicSummaryKey,
} from "./epic.js";

const CODE = "0123456789abcdef0123456789abcdef";

const page = (authorizationCode: string | null, indent?: number) =>
  JSON.stringify(
    {
      warning: "Do not share this code with any 3rd party service.",
      redirectUrl: `https://localhost/launcher/authorized?code=${authorizationCode ?? ""}`,
      authorizationCode,
      exchangeCode: null,
      sid: null,
      ssoV2Enabled: true,
    },
    null,
    indent,
  );

describe("parseEpicSignIn", () => {
  it.each([
    ["the page's text", page(CODE)],
    ["the page's text over several lines", page(CODE, 2)],
    ["a browser's tree of the page", `sid null\nauthorizationCode\t"${CODE}"\nexchangeCode null`],
    ["the code alone", CODE],
    ["the code with its quotes and spaces", `  "${CODE}"\n`],
  ])("finds the code in %s", (_, text) => {
    expect(parseEpicSignIn(text)).toEqual({ kind: "code", code: CODE });
  });

  it("tells a page opened without signing in", () => {
    expect(parseEpicSignIn(page(null))).toEqual({ kind: "not_signed_in" });
    expect(parseEpicSignIn(page(null, 2))).toEqual({ kind: "not_signed_in" });
  });

  it.each([
    ["nothing", ""],
    ["other text", "https://www.epicgames.com/id/login"],
    ["a code of another length", CODE.slice(1)],
    ["a longer code in the page", page(`${CODE}0`)],
    ["other JSON", '{"exchangeCode":null}'],
  ])("refuses %s", (_, text) => {
    expect(parseEpicSignIn(text)).toEqual({ kind: "invalid" });
  });
});

describe("isEpicGame", () => {
  const item = (categories: string[], hasMainGame = false) => ({
    title: "Something",
    categories,
    hasMainGame,
  });

  it("takes games", () => {
    expect(isEpicGame(item(["public", "games", "applications"]))).toBe(true);
    expect(isEpicGame(item(["games"]))).toBe(true);
  });

  it.each([
    ["an add-on", item(["addons"])],
    ["a soundtrack filed under games, which names its game", item(["public", "games"], true)],
    ["wallpapers", item(["public", "digitalextras", "games", "applications"])],
    ["a game's hidden part", item(["games", "hidden"])],
    ["an engine or a tool", item(["public", "software", "applications"])],
  ])("leaves out %s", (_, extra) => {
    expect(isEpicGame(extra)).toBe(false);
  });
});

describe("playedSinceSync", () => {
  const previousSyncAt = new Date("2027-01-02T04:00:00Z");
  const earlier = new Date("2026-05-01T10:00:00Z");
  const later = new Date("2027-01-02T18:00:00Z");

  it.each([
    ["more hours than before", 90, 60, earlier, previousSyncAt, true],
    ["the first hours of a game owned for long", 90, 0, earlier, previousSyncAt, true],
    ["the same hours", 60, 60, earlier, previousSyncAt, false],
    ["a game got and played since", 90, undefined, later, previousSyncAt, true],
    ["a game got since and not played", 0, undefined, later, previousSyncAt, false],
    ["an old game the last sync missed", 90, undefined, earlier, previousSyncAt, false],
    ["a new game with no date", 90, undefined, null, previousSyncAt, false],
    ["the first import", 90, undefined, earlier, null, false],
  ])("%s", (_, minutes, minutesBefore, acquiredAt, syncedAt, played) => {
    expect(playedSinceSync({ minutes, minutesBefore, acquiredAt, previousSyncAt: syncedAt })).toBe(
      played,
    );
  });
});

describe("epicSummaryKey", () => {
  it("reads back what it was made of, and nothing as none", () => {
    expect(parseEpicSummaryKey(epicSummaryKey({ unlocked: 5, minutes: 720 }))).toEqual({
      unlocked: 5,
      minutes: 720,
    });
    expect(parseEpicSummaryKey(null)).toEqual({ unlocked: 0, minutes: 0 });
  });
});

describe("epicSetOwner", () => {
  const copy = (name: string, minutes: number, acquired: string | null, inCollection = true) => ({
    name,
    inCollection,
    minutes,
    acquiredAt: acquired === null ? null : new Date(acquired),
  });

  it("takes the copy played most", () => {
    const copies = [copy("beta", 0, "2020-01-01"), copy("game", 90, "2024-01-01")];
    expect(epicSetOwner(copies)?.name).toBe("game");
  });

  it("passes over a copy that leads to no game", () => {
    const copies = [copy("beta", 90, "2020-01-01", false), copy("game", 0, "2024-01-01")];
    expect(epicSetOwner(copies)?.name).toBe("game");
  });

  it("takes the copy got first when none was played", () => {
    const copies = [
      copy("undated", 0, null),
      copy("late", 0, "2024-01-01"),
      copy("early", 0, "2020-01-01"),
    ];
    expect(epicSetOwner(copies)?.name).toBe("early");
  });
});
