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
