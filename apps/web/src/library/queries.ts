import type { LibrarySort, LibraryStatus } from "@mainquest/contracts";
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api.js";

export type LibraryPage = Awaited<ReturnType<ApiClient["library"]["list"]>>;
export type LibraryCounts = Awaited<ReturnType<ApiClient["library"]["counts"]>>;
export type LibraryEntry = Awaited<ReturnType<ApiClient["library"]["entry"]>>;

const LIST_KEY = ["library", "list"];
export const COUNTS_KEY = ["library", "counts"];

/** Long enough to outlast a visit to a game's page, which comes back to the same place. */
const LIST_KEEP_MS = 30 * 60 * 1000;

export const listKey = LIST_KEY;
export const entryKey = (gameId: string) => ["library", "entry", gameId];

interface ListView {
  status: LibraryStatus | undefined;
  sort: LibrarySort;
}

// Never out of date by itself: a game must not move or vanish while someone is looking
// at the list, so it only reloads when `reloadListsNextTime` says so.
export function listOptions(api: ApiClient, { status, sort }: ListView) {
  return infiniteQueryOptions({
    queryKey: [...LIST_KEY, status ?? "all", sort],
    queryFn: ({ pageParam }) =>
      api.library.list({
        sort,
        ...(status ? { status } : {}),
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

export function entryOptions(api: ApiClient, gameId: string) {
  return queryOptions({
    queryKey: entryKey(gameId),
    queryFn: () => api.library.entry({ gameId }),
    retry: false,
  });
}

/** Every list loads afresh the next time it is opened, and the open one stays as it is. */
export function reloadListsNextTime(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: LIST_KEY, refetchType: "none" });
}

export function reloadOpenList(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: LIST_KEY, refetchType: "active" });
}
