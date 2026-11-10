import { SEARCH_LIMIT_MAX, type SearchGame } from "@mainquest/contracts";
import { keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { CATALOG_SEARCH_KEY, listOptions } from "../library/queries.js";

export const SEARCH_DELAY_MS = 300;
export const MIN_QUERY_LENGTH = 2;
const OWN_GAMES_MAX = 50;
const CATALOG_FRESH_MS = 60 * 1000;

export function catalogOptions(api: ApiClient, q: string) {
  return queryOptions({
    queryKey: [...CATALOG_SEARCH_KEY, q.toLowerCase()],
    queryFn: () => api.catalog.search({ q, limit: SEARCH_LIMIT_MAX }),
    // A catalog that didn't answer is worth asking again as soon as the screen wants it.
    staleTime: ({ state }) => (state.data?.state === "ok" ? CATALOG_FRESH_MS : 0),
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/**
 * Two requests, because the failure of one must leave the results of the other on screen.
 * The screen and the list ask for the same amount, so that going from one to the other
 * doesn't ask again.
 */
export function useGameSearch(query: string) {
  const { api } = useApi();
  const isSearching = query.length >= MIN_QUERY_LENGTH;

  const own = useInfiniteQuery({
    ...listOptions(api, { status: undefined, sort: "name", q: query, limit: OWN_GAMES_MAX }),
    enabled: isSearching,
    placeholderData: keepPreviousData,
  });
  const catalog = useQuery({
    ...catalogOptions(api, query),
    enabled: isSearching,
    placeholderData: keepPreviousData,
  });

  const listed: SearchGame[] = (isSearching ? (own.data?.pages[0]?.items ?? []) : []).map(
    ({ gameId, name, releaseYear, coverUrl, status, rating }) => ({
      id: gameId,
      name,
      releaseYear,
      coverUrl,
      entry: { status, rating },
    }),
  );
  const found = isSearching ? (catalog.data?.games ?? []) : [];
  const listedIds = new Set(listed.map(({ id }) => id));
  const ownGames = [...listed, ...found.filter((game) => game.entry && !listedIds.has(game.id))];
  const newGames = found.filter((game) => !game.entry && !listedIds.has(game.id));
  const hasGames = ownGames.length + newGames.length > 0;

  return {
    isSearching,
    ownGames,
    newGames,
    ownFailed: isSearching && own.isError && !own.isFetching,
    // A request that failed says the same to the person as IGDB not answering.
    catalogState: catalog.isError ? ("unavailable" as const) : catalog.data?.state,
    // A catalog on its way must not push down the games already on screen.
    isWaiting: isSearching && !hasGames && (own.isFetching || catalog.isFetching),
    hasAnswer: isSearching && !own.isFetching && !catalog.isFetching,
    retryOwn: () => void own.refetch(),
    retryCatalog: () => void catalog.refetch(),
  };
}

export type GameSearch = ReturnType<typeof useGameSearch>;

const ROWS_MAX = 8;
const OWN_ROWS_MAX = 4;

/** Own games come first, but never so many that a new game can't be seen. */
export function splitRows(ownCount: number, newCount: number) {
  const newRows = Math.min(newCount, ROWS_MAX - Math.min(ownCount, OWN_ROWS_MAX));
  return { ownRows: Math.min(ownCount, ROWS_MAX - newRows), newRows };
}
