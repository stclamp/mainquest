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
 * The platform hours from a service were played on, as a catalog slug: Steam and Epic Games are
 * the PC, and PlayStation is the console of the game's trophy sets, when they name one. Null when unknown.
 */
export function sourcePlatform(
  provider: "steam" | "psn" | "xbox" | "epic",
  trophyPlatforms: readonly string[],
) {
  if (provider === "steam" || provider === "epic") return "win";
  // An Xbox account covers the consoles and the PC alike.
  if (provider === "xbox") return null;
  return defaultPlatform(trophyPlatforms.map((platform) => ({ provider, platform })));
}

/** The month of a day, YYYY-MM-DD, from 0 for January. */
export const monthOf = (date: string) => Number(date.slice(5, 7)) - 1;

/**
 * The game a year's frame shows: the one with the most hours, else the last one completed, else
 * the last platinum or full set. A game without a picture gives way to the next in that order.
 * Each list comes in its own order of preference and is read only when the ones before it give
 * nothing, so that a later one that cannot be read does not cost the frame. Nothing with a
 * picture gives none.
 */
export function pickHero<T extends { backgroundUrl: string | null }>(
  ...lists: readonly (() => readonly T[])[]
): (T & { backgroundUrl: string }) | null {
  for (const list of lists) {
    for (const item of list()) {
      if (item.backgroundUrl !== null) return item as T & { backgroundUrl: string };
    }
  }
  return null;
}

export interface EarnedMoment {
  /** One trophy set or achievement list of one connection. */
  setKey: string;
  gameId: string;
  earnedAt: Date;
  /** Whether this one is the set's platinum. */
  platinum: boolean;
  /** Whether the set has a platinum at all. */
  setHasPlatinum: boolean;
  /** Whether every trophy of the set is earned. */
  setComplete: boolean;
}

export interface SetHighlight {
  setKey: string;
  gameId: string;
  kind: "platinum" | "complete";
  at: Date;
}

/**
 * The big days of trophy sets: a platinum when it came, and for a set with no platinum to stand
 * for it, the last trophy that made it whole. A set with a platinum keeps that for its big day,
 * even when add-ons close it later.
 */
export function setHighlights(moments: readonly EarnedMoment[]): SetHighlight[] {
  const highlights: SetHighlight[] = [];
  const lastOfSet = new Map<string, EarnedMoment>();
  for (const moment of moments) {
    if (moment.platinum) {
      highlights.push({
        setKey: moment.setKey,
        gameId: moment.gameId,
        kind: "platinum",
        at: moment.earnedAt,
      });
    }
    if (!moment.setComplete || moment.setHasPlatinum) continue;
    const last = lastOfSet.get(moment.setKey);
    if (!last || moment.earnedAt > last.earnedAt) lastOfSet.set(moment.setKey, moment);
  }
  for (const { setKey, gameId, earnedAt } of lastOfSet.values()) {
    highlights.push({ setKey, gameId, kind: "complete", at: earnedAt });
  }
  return highlights.sort((a, b) => a.at.getTime() - b.at.getTime());
}
