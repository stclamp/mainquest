import { describe, expect, it } from "vitest";
import { groupPlatforms } from "./platforms.js";
import { coverTint } from "./tint.js";

const solid = (r: number, g: number, b: number) => [r, g, b, 255, r, g, b, 255];

const luminance = (hex: string) => {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};

describe("coverTint", () => {
  it("tells a red cover from a blue one", () => {
    const red = coverTint(solid(200, 10, 10)) ?? "";
    const blue = coverTint(solid(10, 10, 200)) ?? "";

    expect(red).not.toBe(blue);
    expect(red.slice(1, 3) > red.slice(5, 7)).toBe(true);
    expect(blue.slice(5, 7) > blue.slice(1, 3)).toBe(true);
  });

  it.each([
    ["white", solid(255, 255, 255)],
    ["yellow", solid(247, 240, 4)],
    ["red", solid(196, 5, 14)],
  ])("keeps body text legible on %s", (_name, pixels) => {
    const tint = coverTint(pixels) ?? "";

    expect(1.05 / (luminance(tint) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("has nothing to say without pixels", () => {
    expect(coverTint([])).toBeUndefined();
  });
});

describe("groupPlatforms", () => {
  const platform = (slug: string) => ({ slug, name: slug.toUpperCase() });

  it("gives a family one mark, in a fixed order", () => {
    const { families } = groupPlatforms(["ps5", "ps4--1", "win"].map(platform));

    expect(families).toEqual([
      { family: "pc", names: ["WIN"] },
      { family: "playstation", names: ["PS5", "PS4--1"] },
    ]);
  });

  it("keeps Switch apart, because it has no mark to use", () => {
    expect(groupPlatforms(["switch", "switch-2"].map(platform))).toMatchObject({
      families: [],
      hasSwitch: true,
      switchNames: ["SWITCH", "SWITCH-2"],
    });
  });

  it("spells out two rare platforms and counts the rest", () => {
    const { words, moreWords } = groupPlatforms(["c64", "zxs", "dos", "gb"].map(platform));

    expect(words).toEqual(["C64", "ZXS"]);
    expect(moreWords).toEqual(["DOS", "GB"]);
  });
});
