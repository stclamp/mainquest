import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  type QueryClient,
} from "@tanstack/react-query";
import type { ApiClient } from "../api.js";

export type FeedPage = Awaited<ReturnType<ApiClient["diary"]["feed"]>>;
export type FeedDay = FeedPage["days"][number];
export type FeedItem = FeedDay["items"][number];
export type Playthrough = Awaited<ReturnType<ApiClient["playthrough"]["list"]>>[number];

export const DIARY_KEY = ["diary"];
const feedKey = (gameId: string | undefined, language: string) => [
  ...DIARY_KEY,
  "feed",
  gameId ?? "all",
  language,
];
export const playthroughsKey = (gameId: string) => [...DIARY_KEY, "playthroughs", gameId];

export function feedOptions(api: ApiClient, gameId: string | undefined, language: "en" | "ru") {
  return infiniteQueryOptions({
    queryKey: feedKey(gameId, language),
    queryFn: ({ pageParam }) =>
      api.diary.feed({
        language,
        ...(gameId === undefined ? {} : { gameId }),
        ...(pageParam === undefined ? {} : { before: pageParam }),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextBefore }) => nextBefore ?? undefined,
    retry: false,
  });
}

export type StripPage = Awaited<ReturnType<ApiClient["diary"]["strip"]>>;

export function rangeOptions(api: ApiClient, from: string, to: string, language: "en" | "ru") {
  return queryOptions({
    queryKey: [...DIARY_KEY, "range", from, to, language],
    queryFn: () => api.diary.range({ from, to, language }),
    // The month before stays in view, and its start keeps the arrows, until the next one comes.
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function stripOptions(api: ApiClient, gameId: string | undefined) {
  return queryOptions({
    queryKey: [...DIARY_KEY, "strip", gameId ?? "all"],
    queryFn: () => api.diary.strip(gameId === undefined ? {} : { gameId }),
    retry: false,
  });
}

export function playthroughsOptions(api: ApiClient, gameId: string) {
  return queryOptions({
    queryKey: playthroughsKey(gameId),
    queryFn: () => api.playthrough.list({ gameId }),
    retry: false,
  });
}

export function optionsOptions(api: ApiClient, gameId: string) {
  return queryOptions({
    queryKey: [...DIARY_KEY, "options", gameId],
    queryFn: () => api.diary.options({ gameId }),
    retry: false,
  });
}

/**
 * A status, a rating, a note or a playthrough changed: the feed and the playthroughs follow
 * what the server did with it.
 */
export function reloadDiary(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: DIARY_KEY });
}
