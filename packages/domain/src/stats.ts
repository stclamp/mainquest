import { defaultPlatform } from "./diary.js";

/**
 * A way of publishing rather than a kind of game, and it sits on half the catalog: counted, it
 * would top every chart and say nothing.
 */
const NOT_A_GENRE = "indie";
/** Genres named one by one; the rest share one line. */
export const GENRES_SHOWN = 5;

export interface GameMinutes {
  gameId: string;
  minutes: number;
}

/**
 * A game's hours, as on its own page: what the services report when they report any, otherwise
 * what the person wrote down. The two are never added up, since both tell of the same play.
 */
export function gameMinutes(imported: number | undefined, noted: number | undefined): number {
  return imported !== undefined && imported > 0 ? imported : (noted ?? 0);
}

export interface DayPlay {
  gameId: string;
  /** The person's calendar day, YYYY-MM-DD. */
  date: string;
  minutes: number;
  /** A catalog platform slug; empty when unknown. */
  platform: string | null;
}

/**
 * Play by day that counts: a game the services report hours for takes them from its snapshots
 * alone, and its notes are left out, as in the diary's day total; any other game takes its notes.
 */
export function countedPlay(
  tracked: readonly DayPlay[],
  noted: readonly DayPlay[],
  importedGames: ReadonlySet<string>,
): DayPlay[] {
  return [
    ...tracked.filter(({ gameId }) => importedGames.has(gameId)),
    ...noted.filter(({ gameId }) => !importedGames.has(gameId)),
  ];
}

/** The calendar year of a day, YYYY-MM-DD. */
export const yearOf = (date: string) => Number(date.slice(0, 4));

export interface GenreShare {
  /** A catalog genre slug; empty for the line that gathers the rest. */
  genre: string | null;
  minutes: number;
}

/**
 * Hours by genre: each game's hours split evenly between its genres, so that the parts add up to
 * the whole. A game with no genre to count goes to the rest, which comes last.
 */
export function splitGenres(
  games: readonly { minutes: number; genres: readonly string[] }[],
  shown = GENRES_SHOWN,
): GenreShare[] {
  const totals = new Map<string, number>();
  let rest = 0;
  for (const { minutes, genres } of games) {
    if (minutes <= 0) continue;
    const counted = [...new Set(genres)].filter((genre) => genre !== NOT_A_GENRE);
    if (counted.length === 0) {
      rest += minutes;
      continue;
    }
    for (const genre of counted) {
      totals.set(genre, (totals.get(genre) ?? 0) + minutes / counted.length);
    }
  }
  const sorted = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  rest += sorted.slice(shown).reduce((sum, [, minutes]) => sum + minutes, 0);
  const lines: GenreShare[] = sorted
    .slice(0, shown)
    .map(([genre, minutes]) => ({ genre, minutes: Math.round(minutes) }));
  if (rest > 0) lines.push({ genre: null, minutes: Math.round(rest) });
  return lines;
}

/**
 * Whole percents of each value that add up to exactly 100: the remainders lost to rounding go to
 * the values that lost the most. Nothing at all gives zeros.
 */
export function wholeShares(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((value) => (value / total) * 100);
  const shares = exact.map(Math.floor);
  const left = 100 - shares.reduce((sum, share) => sum + share, 0);
  exact
    .map((value, index) => ({ index, lost: value - Math.floor(value) }))
    .sort((a, b) => b.lost - a.lost || a.index - b.index)
    .slice(0, left)
    .forEach(({ index }) => {
      shares[index] = (shares[index] ?? 0) + 1;
    });
  return shares;
}

/**
 * The platform hours from a service were played on, as a catalog slug: Steam is the PC, and
 * PlayStation is the console of the game's trophy sets, when they name one. Empty when unknown.
 */
export function sourcePlatform(provider: "steam" | "psn", trophyPlatforms: readonly string[]) {
  if (provider === "steam") return "win";
  return defaultPlatform(trophyPlatforms.map((platform) => ({ provider, platform })));
}
