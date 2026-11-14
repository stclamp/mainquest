import { describe, expect, it } from "vitest";
import { groupPlatforms } from "./platforms.js";
import { coverBarColor, coverTint } from "./tint.js";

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

describe("coverBarColor", () => {
  const PAGE = luminance("#0f1012");
  const contrast = (hex: string) => (luminance(hex) + 0.05) / (PAGE + 0.05);
  const hsl = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(
      (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
    ) as [number, number, number];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1));
    return { saturation, lightness };
  };

  it.each([
    ["blue", solid(10, 10, 200)],
    ["dark red", solid(90, 5, 10)],
    ["grey", solid(60, 60, 60)],
    ["yellow", solid(247, 240, 4)],
  ])("stands out from the page on %s, but not too bright", (_name, pixels) => {
    const color = coverBarColor(pixels) ?? "";
    const { saturation, lightness } = hsl(color);

    expect(contrast(color)).toBeGreaterThanOrEqual(3);
    expect(saturation).toBeLessThanOrEqual(0.51);
    expect(lightness).toBeGreaterThanOrEqual(0.34);
    expect(lightness).toBeLessThanOrEqual(0.56);
  });

  it("keeps the cover's hue", () => {
    const blue = coverBarColor(solid(10, 10, 200)) ?? "";
    expect(blue.slice(5, 7) > blue.slice(1, 3)).toBe(true);
  });
});
