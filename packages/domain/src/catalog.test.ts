import { describe, expect, it } from "vitest";
import { pickBackground, pickLogo, rankSearchResults } from "./catalog.js";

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
  it("prefers key art without a logo", () => {
    const art = { ...picture("art"), artworkType: 1 };
    const keyArt = { ...picture("key"), artworkType: 2 };

    expect(pickBackground([art, keyArt], [picture("shot")])).toBe("key");
  });

  it("takes a screenshot over any other artwork", () => {
    expect(pickBackground([picture("art")], [picture("shot")])).toBe("shot");
  });

  it("falls back to an artwork, but not to a logo or an infographic", () => {
    expect(pickBackground([picture("art")], [])).toBe("art");
    const notScenic = [5, 7, 8, 12].map((artworkType) => ({ ...picture("no"), artworkType }));
    expect(pickBackground(notScenic, [])).toBeUndefined();
  });

  it("skips animated and narrow pictures", () => {
    const artworks = [picture("gif", 1920, true), picture("narrow", 1279)];

    expect(pickBackground(artworks, [picture("wide", 1280)])).toBe("wide");
  });

  it("leaves a game with nothing usable without a background", () => {
    expect(pickBackground([picture("narrow", 800)], [])).toBeUndefined();
  });
});

describe("pickLogo", () => {
  const logo = (id: string, artworkType: number, alpha = true) => ({
    imageId: id,
    animated: false,
    width: 800,
    artworkType,
    alpha,
  });

  it("prefers white, which reads on any background", () => {
    expect(pickLogo([logo("color", 7), logo("white", 5)])).toBe("white");
  });

  it("falls back to a colour logo", () => {
    expect(pickLogo([logo("art", 1), logo("color", 7)])).toBe("color");
  });

  it("leaves out black logos and files without transparency", () => {
    expect(pickLogo([logo("black", 6), logo("opaque", 7, false)])).toBeUndefined();
  });
});
