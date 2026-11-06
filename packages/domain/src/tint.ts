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
  if (delta === 0) return fromHsl(0, 0, LIGHTNESS);

  const sector =
    max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  const saturation = delta / (1 - Math.abs(max + (max - delta) - 1));
  return fromHsl(sector * 60, Math.min(saturation, MAX_SATURATION), LIGHTNESS);
}
