const MAX_ENTRIES = 500;
const TTL_MS = 24 * 60 * 60 * 1000;

/** Remembers which games a search found. Lost on restart, which only costs a new search. */
export function createSearchCache() {
  // A Map keeps insertion order, so re-inserting on use leaves the coldest entry first.
  const entries = new Map<string, { gameIds: string[]; expiresAt: number }>();
  const keyOf = (text: string) => text.trim().toLowerCase();

  return {
    get(text: string): string[] | undefined {
      const key = keyOf(text);
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      entries.delete(key);
      if (entry.expiresAt <= Date.now()) return undefined;
      entries.set(key, entry);
      return entry.gameIds;
    },

    set(text: string, gameIds: string[]): void {
      const key = keyOf(text);
      entries.delete(key);
      entries.set(key, { gameIds, expiresAt: Date.now() + TTL_MS });
      if (entries.size > MAX_ENTRIES) {
        for (const oldest of entries.keys()) {
          entries.delete(oldest);
          break;
        }
      }
    },
  };
}
