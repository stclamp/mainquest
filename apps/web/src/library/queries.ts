import type { LibrarySort, LibraryStatus } from "@mainquest/contracts";
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api.js";

export type LibraryPage = Awaited<ReturnType<ApiClient["library"]["list"]>>;
export type LibraryCounts = Awaited<ReturnType<ApiClient["library"]["counts"]>>;
export type CatalogSearch = Awaited<ReturnType<ApiClient["catalog"]["search"]>>;
export type LibraryEntry = Awaited<ReturnType<ApiClient["library"]["entry"]>>;

const LIST_KEY = ["library", "list"];
export const COUNTS_KEY = ["library", "counts"];

/** Long enough to outlast a visit to a game's page, which comes back to the same place. */
const LIST_KEEP_MS = 30 * 60 * 1000;

export const listKey = LIST_KEY;
export const entryKey = (gameId: string) => ["library", "entry", gameId];
export const CATALOG_SEARCH_KEY = ["catalog", "search"];
export const shownKey = (gameId: string) => ["library", "shown", gameId];

interface ListView {
  status: LibraryStatus | undefined;
  sort: LibrarySort;
  q?: string;
  limit?: number;
}

// Never out of date by itself: a game must not move or vanish while someone is looking
// at the list, so it only reloads when `reloadListsNextTime` says so.
export function listOptions(api: ApiClient, { status, sort, q, limit }: ListView) {
  return infiniteQueryOptions({
    queryKey: [...LIST_KEY, status ?? "all", sort, q, limit],
    queryFn: ({ pageParam }) =>
      api.library.list({
        sort,
        ...(status ? { status } : {}),
        ...(q === undefined ? {} : { q }),
        ...(limit === undefined ? {} : { limit }),
        ...(pageParam === undefined ? {} : { cursor: pageParam }),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: LIST_KEEP_MS,
    retry: false,
  });
}

export function countsOptions(api: ApiClient) {
  return queryOptions({
    queryKey: COUNTS_KEY,
    queryFn: () => api.library.counts(),
    retry: false,
  });
}

const SPOTLIGHT_KEY = ["library", "spotlight"];
export const VIEW_KEY = ["library", "view"];

export function spotlightOptions(api: ApiClient) {
  return queryOptions({
    queryKey: SPOTLIGHT_KEY,
    queryFn: () => api.library.spotlight(),
    retry: false,
  });
}

export function viewOptions(api: ApiClient) {
  return queryOptions({
    queryKey: VIEW_KEY,
    queryFn: () => api.library.view(),
    retry: false,
    // A wrong guess only costs a moment of the default view.
    staleTime: Infinity,
  });
}

/** A change of status can change which game belongs at the top of the home screen. */
export function reloadSpotlight(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: SPOTLIGHT_KEY });
}

export function entryOptions(api: ApiClient, gameId: string) {
  return queryOptions({
    queryKey: entryKey(gameId),
    queryFn: () => api.library.entry({ gameId }),
    retry: false,
  });
}

export function gameOptions(api: ApiClient, gameId: string, language: "en" | "ru") {
  return queryOptions({
    queryKey: ["catalog", "game", gameId, language],
    queryFn: () => api.catalog.game({ gameId, language }),
    retry: false,
    // A change of language swaps the text in place instead of blanking the page while it loads.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === gameId ? previous : undefined,
  });
}

/** Every list loads afresh the next time it is opened, and the open one stays as it is. */
export function reloadListsNextTime(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: LIST_KEY, refetchType: "none" });
  // Results of the catalog say which games are new, and this one no longer is.
  void queryClient.invalidateQueries({ queryKey: CATALOG_SEARCH_KEY, refetchType: "none" });
}

const addingToGrid = new WeakSet<QueryClient>();

const OPEN_GRIDS = {
  queryKey: LIST_KEY,
  type: "active",
  // The fifth part of the key is the query of a search.
  predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[4] === undefined,
} as const;

/**
 * The header's search sits above whichever list is open, and a game added there belongs in
 * it at once. Search results stay as they are: they must not move a game someone just added.
 */
export function reloadOpenListsAfterAdding(queryClient: QueryClient): void {
  addingToGrid.add(queryClient);
  void queryClient.refetchQueries({ ...OPEN_GRIDS }).finally(() => {
    addingToGrid.delete(queryClient);
  });
}

/** A change cancels whatever lists are loading, which here would lose the added game. */
export const isAddingToGrid = (queryClient: QueryClient) => addingToGrid.has(queryClient);

export function reloadOpenList(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: LIST_KEY, refetchType: "active" });
}
