const MAX_SATURATION = 0.3;
const LIGHTNESS = 0.09;
const CHANNELS = 4;

const toHex = (value: number) =>
  Math.round(value * 255)
    .toString(16)
    .padStart(2, "0");

function fromHsl(hue: number, saturation: number, lightness: number) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const channel = (shift: number) => {
    const position = (shift + hue / 30) % 12;
    const amount = chroma / 2;
    return lightness - amount * Math.max(-1, Math.min(position - 3, 9 - position, 1));
  };
  return `#${toHex(channel(0))}${toHex(channel(8))}${toHex(channel(4))}`;
}

/**
 * The colour of a game, from the pixels of its cover, kept so dark that text on it stays as
 * legible as on the plain page. Saturated pixels count for more: a greyish average of a
 * colourful cover would look like no colour at all.
 */
export function coverTint(pixels: ArrayLike<number>): string | undefined {
  const hue = coverHue(pixels);
  return hue && fromHsl(hue.hue, Math.min(hue.saturation, MAX_SATURATION), LIGHTNESS);
}

const BAR_MAX_SATURATION = 0.5;
const BAR_MIN_LIGHTNESS = 0.35;
const BAR_MAX_LIGHTNESS = 0.55;
const BAR_STEP = 0.01;
/** A bar is a shape, not text: 3:1 against the page is what tells it apart. */
const BAR_CONTRAST = 3;
const PAGE_BACKGROUND = "#0f1012";

function luminance(hex: string): number {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

/**
 * The colour of a game as a bar of the diary's strip: the cover's hue, lighter than the page's
 * tint so that it stands out from the page, and no brighter than the text around it.
 */
export function coverBarColor(pixels: ArrayLike<number>): string | undefined {
  const hue = coverHue(pixels);
  if (!hue) return undefined;
  const saturation = Math.min(hue.saturation, BAR_MAX_SATURATION);
  let lightness = BAR_MIN_LIGHTNESS;
  let color = fromHsl(hue.hue, saturation, lightness);
  while (contrast(color, PAGE_BACKGROUND) < BAR_CONTRAST && lightness < BAR_MAX_LIGHTNESS) {
    lightness = Math.min(lightness + BAR_STEP, BAR_MAX_LIGHTNESS);
    color = fromHsl(hue.hue, saturation, lightness);
  }
  return color;
}

/** Saturated pixels count for more: a greyish average of a colourful cover is no colour. */
function coverHue(pixels: ArrayLike<number>): { hue: number; saturation: number } | undefined {
  let [red, green, blue, weight] = [0, 0, 0, 0];

  for (let index = 0; index + 2 < pixels.length; index += CHANNELS) {
    const [r = 0, g = 0, b = 0] = [pixels[index], pixels[index + 1], pixels[index + 2]];
    const pixelWeight = Math.max(r, g, b) - Math.min(r, g, b) + 1;
    red += r * pixelWeight;
    green += g * pixelWeight;
    blue += b * pixelWeight;
    weight += pixelWeight;
  }
  if (weight === 0) return undefined;

  const [r, g, b] = [red, green, blue].map((sum) => sum / weight / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return { hue: 0, saturation: 0 };

  const sector =
    max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { hue: sector * 60, saturation: delta / (1 - Math.abs(max + (max - delta) - 1)) };
}
