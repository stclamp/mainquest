/** A Steam profile as a person may give it: the account number, or the custom name of its address. */
export type SteamProfile = { kind: "id"; steamId: string } | { kind: "vanity"; name: string };

const STEAM_ID = /^\d{17}$/u;
// Steam allows 2 to 32 letters, digits, dashes and underscores in a custom address.
const VANITY = /^[\w-]{2,32}$/u;
const PROFILE_URL =
  /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/(profiles|id)\/([^/?#\s]+)\/?(?:[?#].*)?$/iu;

/** Undefined when the text can't be a profile, so the person learns that before any request. */
export function parseSteamProfile(input: string): SteamProfile | undefined {
  const text = input.trim();
  const url = PROFILE_URL.exec(text);
  if (url) {
    const [, kind = "", value = ""] = url;
    if (kind.toLowerCase() === "profiles") {
      return STEAM_ID.test(value) ? { kind: "id", steamId: value } : undefined;
    }
    return VANITY.test(value) ? { kind: "vanity", name: value } : undefined;
  }
  if (STEAM_ID.test(text)) return { kind: "id", steamId: text };
  if (VANITY.test(text)) return { kind: "vanity", name: text };
  return undefined;
}

const MARKS = /[™®©]/gu;
// Stores that cannot type the signs spell them out.
const SPELLED_MARKS = /\((?:tm|r|c)\)/gu;
// A store sells one game per region and tags the name; the catalog keeps one name for all.
// "Us" and "Row" end real titles (Among Us, Saints Row), so they count only in brackets.
const REGION_TAG = /\s+(?:ru|eu|uk|cis|\((?:ru|eu|us|uk|cis|row)\)|\[(?:ru|eu|us|uk|cis|row)\])$/u;
const SPACES = /\s+/gu;

// A mark glued to the next word still separates the words; before ":" or a space it leaves nothing.
function wordGap(mark: string, offset: number, title: string): string {
  return /[\p{L}\p{N}]/u.test(title.charAt(offset + mark.length)) ? " " : "";
}

/**
 * Store names and catalog names differ in small ways that mean nothing: a curly apostrophe,
 * a trademark sign, a region tag at the end, a line break. Anything else is a real difference.
 */
export function normalizeTitle(title: string): string {
  // The marks go first: NFKC would spell ™ out as "TM".
  return title
    .replace(MARKS, wordGap)
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(SPELLED_MARKS, wordGap)
    .replace(SPACES, " ")
    .trim()
    .replace(REGION_TAG, "");
}

/** The one candidate whose name is the same title, or undefined when none is or several are. */
export function pickExactTitle<T extends { name: string }>(
  title: string,
  candidates: T[],
): T | undefined {
  const wanted = normalizeTitle(title);
  const same = candidates.filter(({ name }) => normalizeTitle(name) === wanted);
  return same.length === 1 ? same[0] : undefined;
}

// Making a formatter costs far more than using one, and a year of statistics asks for a day
// tens of thousands of times in a handful of zones.
const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day `instant` falls on for someone in `timeZone`, as `YYYY-MM-DD`. */
export function localDate(instant: Date, timeZone: string): string {
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    // Canadian English writes dates in the ISO order.
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormats.set(timeZone, format);
  }
  return format.format(instant);
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/** How long ago a game was started for it to still count as one being played now. */
export const RECENT_PLAY_DAYS = 14;

export interface RecentCandidate {
  lastPlayedAt: Date | null;
  hintDismissedAt: Date | null;
  status: string;
}

/**
 * Only games someone hasn't sorted yet or only meant to play: for the rest the status already
 * says more than a launch does. Hiding the hint lasts until the game is started again.
 */
export function isRecentlyPlayed(game: RecentCandidate, now: Date): boolean {
  const { lastPlayedAt, hintDismissedAt, status } = game;
  if (lastPlayedAt === null) return false;
  if (status !== "unsorted" && status !== "want") return false;
  if (now.getTime() - lastPlayedAt.getTime() > RECENT_PLAY_DAYS * 24 * 60 * 60_000) return false;
  return hintDismissedAt === null || hintDismissedAt <= lastPlayedAt;
}
