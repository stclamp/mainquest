import { SEARCH_LIMIT_MAX } from "@mainquest/contracts";
import type { GameSummary, ImageKind } from "@mainquest/contracts";
import { findEntries, findGame, findGames, isInLibrary, saveIgdbGames } from "@mainquest/db";
import type { Db, NewIgdbGame } from "@mainquest/db";
import { pickBackground, rankSearchResults } from "@mainquest/domain";
import { createIgdbClient, IgdbError } from "../../providers/igdb.js";
import type { IgdbGame } from "../../providers/igdb.js";
import type { Fetch } from "../../providers/key-check.js";
import type { KeyStore } from "../admin/keys.js";
import { createSearchCache } from "./search-cache.js";

interface CatalogOptions {
  db: Db;
  keys: KeyStore;
  fetch: Fetch;
}

export const imageUrl = (kind: ImageKind, imageId: string | null) =>
  imageId === null ? null : `/api/images/${kind}/${imageId}`;

function toRow(game: IgdbGame): NewIgdbGame {
  return {
    igdbId: game.igdbId,
    name: game.name,
    releaseYear: game.firstReleaseDate?.getUTCFullYear() ?? null,
    genres: game.genres,
    platforms: game.platforms,
    summary: game.summary ?? null,
    igdbUrl: game.url,
    coverImageId: game.coverImageId ?? null,
    backgroundImageId: pickBackground(game.artworks, game.screenshots) ?? null,
  };
}

export function createCatalog({ db, keys, fetch }: CatalogOptions) {
  const igdb = createIgdbClient(fetch);
  const cache = createSearchCache();

  function summaries(gameIds: string[], limit: number): GameSummary[] {
    return findGames(db, gameIds.slice(0, limit)).map((game) => ({
      id: game.id,
      name: game.name,
      releaseYear: game.releaseYear,
      coverUrl: imageUrl("covers", game.coverImageId),
    }));
  }

  // The catalog also matches other languages and partial titles, which a search of the
  // collection by name can't, so only here can a person's own game be told from a new one.
  function withEntries(games: GameSummary[], userId: string) {
    const ids = games.map(({ id }) => id);
    const entries = new Map(findEntries(db, userId, ids).map((row) => [row.gameId, row]));
    return games.map((game) => {
      const entry = entries.get(game.id);
      return { ...game, entry: entry ? { status: entry.status, rating: entry.rating } : null };
    });
  }

  return {
    hasGame: (gameId: string) => findGame(db, gameId) !== undefined,

    async search(text: string, limit: number, userId: string) {
      const igdbKeys = keys.igdb();
      if (igdbKeys === undefined) return { games: [], state: "unconfigured" as const };

      const cached = cache.get(text);
      if (cached !== undefined) {
        return { games: withEntries(summaries(cached, limit), userId), state: "ok" as const };
      }

      try {
        const { relevant, byName } = await igdb.search(igdbKeys, text);
        // Always the widest list, so that one cached search serves every limit.
        const found = rankSearchResults(relevant, byName).slice(0, SEARCH_LIMIT_MAX);
        const gameIds = saveIgdbGames(db, found.map(toRow), new Date());
        cache.set(text, gameIds);
        return { games: withEntries(summaries(gameIds, limit), userId), state: "ok" as const };
      } catch (error) {
        if (!(error instanceof IgdbError)) throw error;
        console.error(error.message);
        return { games: [], state: "unavailable" as const };
      }
    },

    game(gameId: string, userId: string) {
      const game = findGame(db, gameId);
      if (game === undefined) return undefined;
      return {
        id: game.id,
        name: game.name,
        releaseYear: game.releaseYear,
        genres: game.genres,
        platforms: game.platforms,
        summary: game.summary,
        igdbUrl: game.igdbUrl,
        coverUrl: imageUrl("covers", game.coverImageId),
        // Backgrounds are only served for games in the person's collection.
        backgroundUrl: isInLibrary(db, userId, game.id)
          ? imageUrl("backgrounds", game.backgroundImageId)
          : null,
        fetchedAt: game.fetchedAt.toISOString(),
      };
    },
  };
}

export type Catalog = ReturnType<typeof createCatalog>;
