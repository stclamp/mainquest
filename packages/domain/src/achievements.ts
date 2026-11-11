/**
 * Sony publishes no limit and bans accounts that ask too much, so the whole server makes at most
 * this many PlayStation requests a day. Trophy lists fill in over a few nights instead.
 */
export const PSN_DAILY_REQUESTS = 500;

/** Both interface languages; Sony answers in either, and falls back to English by itself. */
export const ACHIEVEMENT_LANGUAGES = ["en", "ru"] as const;
export type AchievementLanguage = (typeof ACHIEVEMENT_LANGUAGES)[number];

/**
 * Requests one trophy list costs: the shared descriptions in each language, with the names of
 * the expansions when there are any, and then what the person has earned.
 */
export function achievementListCost(needsDefinitions: boolean, hasGroups: boolean): number {
  if (!needsDefinitions) return 1;
  const perLanguage = hasGroups ? 2 : 1;
  return perLanguage * ACHIEVEMENT_LANGUAGES.length + 1;
}

export interface ListCandidate {
  setId: string;
  /** What the service last said about the set's progress. */
  sourceUpdatedAt: string | null;
  /** Whether the list was ever loaded. */
  loaded: boolean;
  /** The service's value at the time the list was last loaded. */
  loadedUpdatedAt: string | null;
}

/** Whether the person's list is behind what the service says, or was never loaded. */
export const isListStale = ({
  sourceUpdatedAt,
  loaded,
  loadedUpdatedAt,
}: Omit<ListCandidate, "setId">) => !loaded || loadedUpdatedAt !== sourceUpdatedAt;

/**
 * The lists to load, the most recently played first: those are the games the person is most
 * likely to open while the rest wait for the next nights.
 */
export function listsToLoad<T extends ListCandidate>(candidates: T[]): T[] {
  return candidates
    .filter(isListStale)
    .sort((a, b) => (b.sourceUpdatedAt ?? "").localeCompare(a.sourceUpdatedAt ?? ""));
}

/**
 * Steam's lists to load, the most recently played first. Steam tells no moment a game's
 * achievements changed, so the last time the game was played stands in for it.
 */
export function steamListsToLoad<T extends ListCandidate & { lastPlayedAt: Date | null }>(
  candidates: T[],
): T[] {
  return candidates
    .filter(isListStale)
    .sort((a, b) => (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0));
}
