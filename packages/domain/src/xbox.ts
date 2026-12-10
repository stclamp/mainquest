// Xbox allows up to 15 letters, digits and spaces; the newer gamertags add `#` and up to four
// digits that tell people with the same name apart.
const GAMERTAG = /^([A-Za-z0-9 ]{1,15})(?:#(\d{1,4}))?$/u;

/**
 * The gamertag as Xbox's profile lookup takes it, or undefined for text that can't be one, so the
 * person learns that before any request. The lookup doesn't understand `#`: `MossyFern#4821` is
 * found as `MossyFern4821`.
 */
export function parseGamertag(input: string): string | undefined {
  const parts = GAMERTAG.exec(input.trim());
  if (!parts) return undefined;
  const [, name = "", suffix = ""] = parts;
  if (name.trim() === "") return undefined;
  return `${name.trim()}${suffix}`;
}

/** What Xbox's list of played titles says about one game's achievements. */
export interface XboxAchievementCounts {
  currentAchievements: number;
  currentGamerscore: number;
  totalGamerscore: number;
}

/** One game of the person's Xbox history. */
export interface XboxTitle {
  titleId: string;
  name: string;
  devices: string[];
  /** The Microsoft Store ID, which IGDB knows the game by; absent for some older games. */
  productId: string | null;
  lastPlayedAt: Date | null;
  achievements: XboxAchievementCounts;
}

/**
 * The games worth importing. Titles seen only on `Win32` are games of other launchers the Xbox PC
 * app noticed: no hours, no achievements, no store ID.
 */
export function importableTitles(titles: XboxTitle[]): XboxTitle[] {
  return titles.filter(({ devices }) => devices.some((device) => device !== "Win32"));
}

/** Xbox 360 games keep their achievements in an older format, asked for in another way. */
export const isXbox360Title = ({ devices }: Pick<XboxTitle, "devices">) =>
  devices.includes("Xbox360");

/**
 * Changes whenever the person unlocks an achievement or an expansion adds some, so a list is
 * asked for again only when it does.
 */
export const xboxSummaryKey = ({
  currentAchievements,
  currentGamerscore,
  totalGamerscore,
}: XboxAchievementCounts) =>
  `${String(currentAchievements)}/${String(currentGamerscore)}/${String(totalGamerscore)}`;

/** Microsoft names an unknown unlock time by the first day of year 1. */
export function xboxUnlockTime(value: string | undefined): Date | null {
  if (value === undefined || value.startsWith("0001-")) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Microsoft publishes no limit, so the whole server makes at most this many Xbox requests a day.
 * Achievement lists fill in over a few nights for the biggest histories.
 */
export const XBOX_DAILY_REQUESTS = 1500;
