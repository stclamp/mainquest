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

/** Artworks are made to be looked at, so a screenshot only stands in when there is none. */
export function pickBackground(artworks: Picture[], screenshots: Picture[]): string | undefined {
  const usable = ({ animated, width }: Picture) => !animated && width >= MIN_BACKGROUND_WIDTH;
  return (artworks.find(usable) ?? screenshots.find(usable))?.imageId;
}
