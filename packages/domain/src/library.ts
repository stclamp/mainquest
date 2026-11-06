export type LibraryStatus = "unsorted" | "playing" | "completed" | "want" | "dropped";

export interface EntryState {
  status: LibraryStatus;
  rating: number | null;
}

export interface EntryChange {
  status?: Exclude<LibraryStatus, "unsorted"> | undefined;
  /** `null` clears the rating. */
  rating?: number | null | undefined;
}

/**
 * What a change leaves behind, or `undefined` if there is nothing to keep: clearing the
 * rating of a game that was never added. Rating a new game files it as completed, since
 * people almost always rate what they have played. A game already in the collection keeps
 * its status, because a rating alone says nothing about where someone stands with it.
 */
export function applyEntryChange(
  current: EntryState | undefined,
  { status, rating }: EntryChange,
): EntryState | undefined {
  if (current === undefined && status === undefined && rating == null) return undefined;

  return {
    status: status ?? current?.status ?? "completed",
    rating: rating === undefined ? (current?.rating ?? null) : rating,
  };
}
