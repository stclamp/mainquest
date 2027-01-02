// Epic's sign-in page ends on a page of plain JSON with the code in it. It can be copied raw, or
// from a browser that shows JSON as a tree and leaves its quotes, colons and commas out.
const CODE_FIELD = /authorizationCode["']?\s*:?\s*["']?([0-9a-f]{32})(?![0-9a-f])/iu;
const NO_CODE_FIELD = /authorizationCode["']?\s*:?\s*null\b/iu;
const BARE_CODE = /^["']?([0-9a-f]{32})["']?$/iu;

export type EpicSignInText =
  | { kind: "code"; code: string }
  /** Epic's page, opened by someone who isn't signed in there: it has no code. */
  | { kind: "not_signed_in" }
  | { kind: "invalid" };

/** The one-time code in the text copied from Epic's page, or the code alone. */
export function parseEpicSignIn(text: string): EpicSignInText {
  const code = (BARE_CODE.exec(text.trim()) ?? CODE_FIELD.exec(text))?.[1];
  if (code !== undefined) return { kind: "code", code };
  return { kind: NO_CODE_FIELD.test(text) ? "not_signed_in" : "invalid" };
}

/** What Epic's catalog says of something in the person's library. */
export interface EpicCatalogItem {
  title: string;
  categories: string[];
  /** An add-on names the game it belongs to. */
  hasMainGame: boolean;
}

const NOT_GAMES = ["addons", "hidden", "digitalextras"];

/** Whether it is a game, and not an add-on, a soundtrack, a wallpaper or a tool. */
export const isEpicGame = ({ categories, hasMainGame }: EpicCatalogItem) =>
  !hasMainGame &&
  categories.includes("games") &&
  !categories.some((path) => NOT_GAMES.includes(path));

export interface EpicHours {
  minutes: number;
  /** The hours at the last sync; undefined for something that sync didn't bring. */
  minutesBefore: number | undefined;
  acquiredAt: Date | null;
  /** Null at the first import, which has nothing to compare the hours with. */
  previousSyncAt: Date | null;
}

/**
 * Whether the game was played since the last sync. Epic never says when a game was last started:
 * more hours than before mean it was. All the hours of a game new to the list are only new if the
 * person got it since; otherwise there is no telling when they were played.
 */
export function playedSinceSync({
  minutes,
  minutesBefore,
  acquiredAt,
  previousSyncAt,
}: EpicHours): boolean {
  if (previousSyncAt === null) return false;
  if (minutesBefore !== undefined) return minutes > minutesBefore;
  return minutes > 0 && acquiredAt !== null && acquiredAt > previousSyncAt;
}

/** What an Epic game's achievements are known by between syncs. */
export interface EpicAchievementCounts {
  unlocked: number;
  /** Of every copy of the game: they share one list. */
  minutes: number;
}

/**
 * Changes when the person unlocks an achievement, and also when they play on: Epic never says that
 * a developer added some, so a game still played is looked at again.
 */
export const epicSummaryKey = ({ unlocked, minutes }: EpicAchievementCounts) =>
  `${String(unlocked)}/${String(minutes)}`;

/** The counts a key was made of; nothing known reads as none. */
export function parseEpicSummaryKey(key: string | null): EpicAchievementCounts {
  const [unlocked = 0, minutes = 0] = (key ?? "0/0").split("/").map(Number);
  return { unlocked, minutes };
}

/**
 * The copy of a game that holds its achievements. Two copies in one namespace share one list, and
 * counted under both it would count twice: the one played most has it, or the one got first. A
 * copy that leads to no game of the collection only has it when they all are such.
 */
export function epicSetOwner<
  T extends { minutes: number; acquiredAt: Date | null; inCollection: boolean },
>(copies: T[]): T | undefined {
  const gotAt = ({ acquiredAt }: T) => acquiredAt?.getTime() ?? Infinity;
  return copies.toSorted(
    (a, b) =>
      Number(b.inCollection) - Number(a.inCollection) ||
      b.minutes - a.minutes ||
      (gotAt(a) < gotAt(b) ? -1 : 1),
  )[0];
}

/**
 * Epic publishes no limit, so the whole server makes at most this many requests a day before
 * achievement lists wait for the next night.
 */
export const EPIC_DAILY_REQUESTS = 1500;
