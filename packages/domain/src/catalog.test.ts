import { describe, expect, it } from "vitest";
import { pickBackground, rankSearchResults } from "./catalog.js";

const entry = (igdbId: string, ratingCount = 0) => ({ igdbId, ratingCount });
const picture = (imageId: string, width = 1920, animated = false) => ({ imageId, width, animated });

describe("rankSearchResults", () => {
  it("orders by rating count and drops duplicates", () => {
    const ranked = rankSearchResults([entry("a"), entry("b", 10)], [entry("b", 10), entry("c", 5)]);

    expect(ranked.map(({ igdbId }) => igdbId)).toEqual(["b", "c", "a"]);
  });

  it("keeps the relevance order among unrated games", () => {
    const ranked = rankSearchResults([entry("b"), entry("a")], [entry("c")]);

    expect(ranked.map(({ igdbId }) => igdbId)).toEqual(["b", "a", "c"]);
  });
});

describe("pickBackground", () => {
  it("prefers an artwork", () => {
    expect(pickBackground([picture("art")], [picture("shot")])).toBe("art");
  });

  it("falls back to a screenshot", () => {
    expect(pickBackground([], [picture("shot")])).toBe("shot");
  });

  it("skips animated and narrow pictures", () => {
    const artworks = [picture("gif", 1920, true), picture("narrow", 1279)];

    expect(pickBackground(artworks, [picture("wide", 1280)])).toBe("wide");
  });

  it("leaves a game with nothing usable without a background", () => {
    expect(pickBackground([picture("narrow", 800)], [])).toBeUndefined();
  });
});
