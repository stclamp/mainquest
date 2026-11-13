import { BULK_MAX } from "@mainquest/contracts";
import type { LibraryItem, LibrarySelection, LibraryStatus } from "@mainquest/contracts";
import { useMutation, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { reloadDiary } from "../diary/queries.js";
import { useApi } from "../auth/session.js";
import type { ApiClient } from "../api.js";
import {
  CATALOG_SEARCH_KEY,
  COUNTS_KEY,
  listKey,
  reloadOpenList,
  reloadSpotlight,
  type LibraryCounts,
  type LibraryPage,
} from "./queries.js";
import { useReportSaveFailed } from "./SaveNotice.js";

export type SettableStatus = Exclude<LibraryStatus, "unsorted">;

/** Games marked one by one, or every game of the filter apart from those taken back out. */
export type Chosen =
  | { kind: "some"; ids: ReadonlySet<string> }
  | { kind: "all"; status: LibraryStatus | undefined; except: ReadonlySet<string> };

export const isChosen = (chosen: Chosen, game: Pick<LibraryItem, "gameId" | "status">) =>
  chosen.kind === "some"
    ? chosen.ids.has(game.gameId)
    : (chosen.status === undefined || chosen.status === game.status) &&
      !chosen.except.has(game.gameId);

/** As many requests as it takes, one after another: the server takes a thousand at a time. */
function requestsFor(chosen: Chosen): LibrarySelection[] {
  if (chosen.kind === "all") {
    return [
      {
        filter: chosen.status === undefined ? {} : { status: chosen.status },
        except: [...chosen.except],
      },
    ];
  }
  const ids = [...chosen.ids];
  const requests: LibrarySelection[] = [];
  for (let start = 0; start < ids.length; start += BULK_MAX) {
    requests.push({ ids: ids.slice(start, start + BULK_MAX) });
  }
  return requests;
}

/** Counts the requests the server took, so a failure halfway knows some games did change. */
interface Sent {
  count: number;
}

async function sendAll(
  chosen: Chosen,
  send: (selection: LibrarySelection) => Promise<unknown>,
  sent: Sent = { count: 0 },
): Promise<void> {
  for (const selection of requestsFor(chosen)) {
    await send(selection);
    sent.count += 1;
  }
}

type Snapshot = [readonly unknown[], unknown][];

function takeSnapshot(queryClient: QueryClient): Snapshot {
  return [
    ...queryClient.getQueriesData({ queryKey: listKey }),
    ...queryClient.getQueriesData({ queryKey: COUNTS_KEY }),
  ];
}

/** The filter a list was loaded for: the third part of its key, `all` for none. */
const filterOf = (queryKey: readonly unknown[]) =>
  queryKey[2] === "all" ? undefined : (queryKey[2] as LibraryStatus);

/**
 * Shows the new status on every loaded list at once: the label changes where the game stays,
 * and it leaves a filter it no longer belongs to.
 */
function showStatus(
  queryClient: QueryClient,
  chosen: Chosen,
  status: SettableStatus,
  shownGames: LibraryItem[],
) {
  for (const { queryKey } of queryClient.getQueryCache().findAll({ queryKey: listKey })) {
    const filter = filterOf(queryKey);
    queryClient.setQueryData<InfiniteData<LibraryPage>>(queryKey, (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.flatMap((item) => {
                if (!isChosen(chosen, item)) return item;
                if (filter !== undefined && filter !== status) return [];
                return { ...item, status };
              }),
            })),
          }
        : data,
    );
  }

  queryClient.setQueryData<LibraryCounts>(COUNTS_KEY, (counts) => {
    if (!counts) return counts;
    const next = { ...counts };
    if (chosen.kind === "some") {
      for (const game of shownGames) {
        if (!chosen.ids.has(game.gameId) || game.status === status) continue;
        next[game.status] -= 1;
        next[status] += 1;
      }
      return next;
    }
    // Under "all" the games come from every status, and only the server knows how many each.
    if (chosen.status === undefined || chosen.status === status) return next;
    const moved = Math.max(0, counts[chosen.status] - chosen.except.size);
    next[chosen.status] -= moved;
    next[status] += moved;
    return next;
  });
}

function afterBulk(queryClient: QueryClient) {
  // Done on purpose and all at once, so the open list may well rearrange now.
  reloadOpenList(queryClient);
  void queryClient.invalidateQueries({ queryKey: listKey, refetchType: "none" });
  void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
  void queryClient.invalidateQueries({ queryKey: CATALOG_SEARCH_KEY, refetchType: "none" });
  reloadSpotlight(queryClient);
  reloadDiary(queryClient);
}

interface StatusChange {
  chosen: Chosen;
  status: SettableStatus;
  /** The games on screen, which say what the counts lose for a choice made one by one. */
  shownGames: LibraryItem[];
}

/** Changes at once and falls back, with a word at the bottom, if the server refuses. */
export function useBulkStatus() {
  const { api, queryClient } = useApi();
  const reportFailed = useReportSaveFailed();

  return useMutation({
    mutationFn: ({ chosen, status, sent }: StatusChange & { sent: Sent }) =>
      sendAll(chosen, (selection) => api.library.bulkSetStatus({ selection, status }), sent),
    onMutate: async ({ chosen, status, shownGames }) => {
      await Promise.all(
        [listKey, COUNTS_KEY].map((queryKey) => queryClient.cancelQueries({ queryKey })),
      );
      const snapshot = takeSnapshot(queryClient);
      showStatus(queryClient, chosen, status, shownGames);
      return { snapshot };
    },
    onError: (_error, { sent }, context) => {
      for (const [queryKey, data] of context?.snapshot ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      reportFailed();
      // Part of a long choice went through before the refusal: only the server knows which.
      if (sent.count > 0) afterBulk(queryClient);
      else void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
    },
    onSuccess: () => {
      afterBulk(queryClient);
    },
  });
}

/** Not shown in advance: the window waits for the answer, as it does for one game. */
export function useBulkRemove(api: ApiClient, queryClient: QueryClient) {
  return useMutation({
    mutationFn: (chosen: Chosen) =>
      sendAll(chosen, (selection) => api.library.bulkRemove({ selection })),
    onSuccess: () => {
      afterBulk(queryClient);
    },
  });
}
