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
  /** Set on artworks, which range from key art to icons and infographics. */
  artworkType?: number | undefined;
  /** Whether the file has transparency. */
  alpha?: boolean | undefined;
}

const MIN_BACKGROUND_WIDTH = 1280;

const ARTWORK = 1;
const KEY_ART_WITHOUT_LOGO = 2;
const KEY_ART_WITH_LOGO = 3;
const CONCEPT_ART = 4;
const LOGO_WHITE = 5;
const LOGO_COLOR = 7;
const HISTORICAL_ARTWORK = 15;

const SCENIC_ARTWORKS = new Set([ARTWORK, KEY_ART_WITH_LOGO, CONCEPT_ART, HISTORICAL_ARTWORK]);

/**
 * Key art without a logo is made to sit behind text. Other artworks often carry slogans and
 * logos, which a wide crop turns into stray text, so a screenshot goes before them.
 */
export function pickBackground(artworks: Picture[], screenshots: Picture[]): string | undefined {
  const usable = ({ animated, width }: Picture) => !animated && width >= MIN_BACKGROUND_WIDTH;
  const scenic = ({ artworkType }: Picture) =>
    artworkType === undefined || SCENIC_ARTWORKS.has(artworkType);
  const keyArt = artworks.filter(({ artworkType }) => artworkType === KEY_ART_WITHOUT_LOGO);
  return (keyArt.find(usable) ?? screenshots.find(usable) ?? artworks.filter(scenic).find(usable))
    ?.imageId;
}

/** Black logos are left out: backgrounds here are dark. An opaque file would show as a box. */
export function pickLogo(artworks: Picture[]): string | undefined {
  const logos = artworks.filter(({ alpha, animated }) => alpha === true && !animated);
  const ofType = (type: number) => logos.find(({ artworkType }) => artworkType === type);
  return (ofType(LOGO_WHITE) ?? ofType(LOGO_COLOR))?.imageId;
}
