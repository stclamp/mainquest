import { SEARCH_LIMIT_MAX } from "@mainquest/contracts";
import type { GameSummary, ImageKind } from "@mainquest/contracts";
import {
  findEntries,
  findExternalId,
  findGame,
  findGames,
  findGamesByExternalIds,
  linkExternalId,
  saveIgdbGames,
  saveSummaryRu,
} from "@mainquest/db";
import type { Db, NewIgdbGame } from "@mainquest/db";
import {
  normalizeTitle,
  pickBackground,
  pickExactTitle,
  pickLogo,
  rankSearchResults,
} from "@mainquest/domain";
import type { AchievementLanguage } from "@mainquest/domain";
import { createIgdbClient, IgdbError } from "../../providers/igdb.js";
import type { ExternalSource, IgdbGame } from "../../providers/igdb.js";
import type { Fetch } from "../../providers/key-check.js";
import type { Pace } from "../../providers/steam.js";
import { createSteamStore, SteamStoreError } from "../../providers/steam-store.js";
import type { KeyStore } from "../admin/keys.js";
import { createSearchCache } from "./search-cache.js";

interface CatalogOptions {
  db: Db;
  keys: KeyStore;
  fetch: Fetch;
  igdbPace?: Pace | undefined;
}

// The page waits for the text, as a search waits for IGDB.
const SUMMARY_TIMEOUT_MS = 3000;
// After a failure the store is left alone for a while, the same as a failed image.
const SUMMARY_FAILURE_PAUSE_MS = 15 * 60 * 1000;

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
    logoImageId: pickLogo(game.artworks) ?? null,
  };
}

export function createCatalog({ db, keys, fetch, igdbPace }: CatalogOptions) {
  const igdb = createIgdbClient(fetch, undefined, igdbPace);
  const cache = createSearchCache();
  const store = createSteamStore(fetch);
  const summaryPausedUntil = new Map<string, number>();
  const summaryRequests = new Map<string, Promise<void>>();

  /**
   * The Steam ID of a game: the one an import linked, or else the one IGDB knows. `null`
   * when IGDB can't be asked now, which says nothing about the game.
   */
  async function steamIdOf(
    gameId: string,
    signal: AbortSignal,
  ): Promise<string | undefined | null> {
    const linked = findExternalId(db, gameId, "steam");
    if (linked !== undefined) return linked;
    const igdbKeys = keys.igdb();
    const igdbId = findExternalId(db, gameId, "igdb");
    if (igdbId === undefined) return undefined;
    if (igdbKeys === undefined) return null;
    const [steamId] = await igdb.externalIdsOf(igdbKeys, "steam", igdbId, signal);
    if (steamId !== undefined) linkExternalId(db, gameId, "steam", steamId);
    return steamId;
  }

  /**
   * Asks the store once for a game's Russian text and keeps the answer, even "none". A
   * failure keeps nothing, so a later visit after the pause asks again.
   */
  async function checkSummaryRu(gameId: string): Promise<void> {
    const signal = AbortSignal.timeout(SUMMARY_TIMEOUT_MS);
    try {
      const steamId = await steamIdOf(gameId, signal);
      if (steamId === null) {
        summaryPausedUntil.set(gameId, Date.now() + SUMMARY_FAILURE_PAUSE_MS);
        return;
      }
      const text = steamId === undefined ? null : await store.russianSummary(steamId, signal);
      saveSummaryRu(db, gameId, text, new Date());
    } catch (error) {
      if (!(error instanceof SteamStoreError || error instanceof IgdbError)) throw error;
      console.error(error.message);
      summaryPausedUntil.set(gameId, Date.now() + SUMMARY_FAILURE_PAUSE_MS);
    }
  }

  /** Several people opening one page at once share one request. */
  function summaryRuChecked(gameId: string): Promise<void> {
    const until = summaryPausedUntil.get(gameId);
    if (until !== undefined) {
      if (until > Date.now()) return Promise.resolve();
      summaryPausedUntil.delete(gameId);
    }
    let request = summaryRequests.get(gameId);
    if (request === undefined) {
      request = checkSummaryRu(gameId).finally(() => summaryRequests.delete(gameId));
      summaryRequests.set(gameId, request);
    }
    return request;
  }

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

    /** Whether the catalog can be asked at all: without keys only known games are found. */
    isConfigured: () => keys.igdb() !== undefined,

    /** Games already on this server under these store IDs, by ID. */
    knownExternalIds: (source: ExternalSource, ids: string[]) =>
      findGamesByExternalIds(db, source, ids),

    /**
     * Asks IGDB which games these store IDs are, keeps them, and remembers each ID's game:
     * that is IGDB's data, so it serves everyone on the server. Throws `IgdbError` when IGDB
     * can't be reached, for the caller to try again later.
     */
    async matchExternalIds(
      source: ExternalSource,
      ids: string[],
      signal?: AbortSignal,
    ): Promise<Map<string, string>> {
      const igdbKeys = keys.igdb();
      if (igdbKeys === undefined || ids.length === 0) return new Map();
      const found = await igdb.findByExternalIds(igdbKeys, source, ids, signal);
      const entries = [...found];
      const gameIds = saveIgdbGames(
        db,
        entries.map(([, game]) => toRow(game)),
        new Date(),
      );
      const matched = new Map<string, string>();
      entries.forEach(([id], index) => {
        const gameId = gameIds[index];
        if (gameId === undefined) return;
        linkExternalId(db, gameId, source, id);
        matched.set(id, gameId);
      });
      return matched;
    },

    /**
     * The games of these IGDB IDs, kept on the server: those it knows already and those IGDB
     * still has, by IGDB ID. Throws `IgdbError` when IGDB can't be reached.
     */
    async loadIgdbIds(ids: string[], signal?: AbortSignal): Promise<Map<string, string>> {
      const loaded = findGamesByExternalIds(db, "igdb", ids);
      const igdbKeys = keys.igdb();
      const unknown = ids.filter((id) => !loaded.has(id));
      if (igdbKeys === undefined || unknown.length === 0) return loaded;
      const found = [...(await igdb.findByIds(igdbKeys, unknown, signal)).values()];
      const gameIds = saveIgdbGames(db, found.map(toRow), new Date());
      found.forEach((game, index) => {
        const gameId = gameIds[index];
        if (gameId !== undefined) loaded.set(game.igdbId, gameId);
      });
      return loaded;
    },

    /**
     * The one game in the catalog with exactly this title. A guess would file the wrong game
     * without anyone noticing, so two games of that name or a near miss give nothing.
     */
    async matchTitle(title: string, signal?: AbortSignal): Promise<string | undefined> {
      const igdbKeys = keys.igdb();
      if (igdbKeys === undefined) return undefined;
      // A trademark sign in the query would only narrow IGDB's search for nothing.
      const candidates = await igdb.findByTitle(igdbKeys, normalizeTitle(title), signal);
      const match = pickExactTitle(title, candidates);
      if (match === undefined) return undefined;
      return saveIgdbGames(db, [toRow(match)], new Date())[0];
    },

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

    async game(gameId: string, language: AchievementLanguage) {
      let game = findGame(db, gameId);
      if (game === undefined) return undefined;
      if (language === "ru" && game.summaryRuCheckedAt === null) {
        await summaryRuChecked(gameId);
        game = findGame(db, gameId) ?? game;
      }
      const russian = language === "ru" && game.summaryRu !== null;
      return {
        id: game.id,
        name: game.name,
        releaseYear: game.releaseYear,
        genres: game.genres,
        platforms: game.platforms,
        summary: russian ? game.summaryRu : game.summary,
        summaryLanguage: russian ? ("ru" as const) : ("en" as const),
        igdbUrl: game.igdbUrl,
        coverUrl: imageUrl("covers", game.coverImageId),
        backgroundUrl: imageUrl("backgrounds", game.backgroundImageId),
        logoUrl: imageUrl("logos", game.logoImageId),
        fetchedAt: game.fetchedAt.toISOString(),
      };
    },
  };
}

export type Catalog = ReturnType<typeof createCatalog>;
