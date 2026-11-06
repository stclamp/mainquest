export interface RankedGame {
  igdbId: string;
  ratingCount: number;
}

/**
 * Relevance alone buries well-known games under obscure ones that repeat the word,
 * and a name match alone misses other languages. Merged and ordered by how many people
 * rated each game, both kinds of query find the game someone means. Unrated games stay in
 * relevance order, so they can't shuffle between two identical searches.
 */
export function rankSearchResults<T extends RankedGame>(relevant: T[], byName: T[]): T[] {
  const merged = new Map<string, T>();
  for (const candidate of [...relevant, ...byName]) {
    if (!merged.has(candidate.igdbId)) merged.set(candidate.igdbId, candidate);
  }
  // Array.prototype.sort is stable, which is what keeps the relevance order on ties.
  return [...merged.values()].sort((a, b) => b.ratingCount - a.ratingCount);
}

export interface Picture {
  imageId: string;
  animated: boolean;
  width: number;
}

const MIN_BACKGROUND_WIDTH = 1280;

/** Artworks often carry slogans and logos, which a wide crop turns into stray text. */
export function pickBackground(screenshots: Picture[], artworks: Picture[]): string | undefined {
  const usable = ({ animated, width }: Picture) => !animated && width >= MIN_BACKGROUND_WIDTH;
  return (screenshots.find(usable) ?? artworks.find(usable))?.imageId;
}
