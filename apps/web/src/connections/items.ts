import type { ImportItem, ImportItemState } from "@mainquest/contracts";
import {
  infiniteQueryOptions,
  useMutation,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { COUNTS_KEY, reloadListsNextTime } from "../library/queries.js";
import { useReportSaveFailed } from "../library/SaveNotice.js";
import { CONNECTIONS_KEY } from "./queries.js";

export type ItemsPage = Awaited<ReturnType<ApiClient["connections"]["items"]>>;
type Counts = ItemsPage["counts"];

const ITEMS_KEY = ["connections", "items"];
const itemsKey = (connectionId: string, state: ImportItemState) => [
  ...ITEMS_KEY,
  connectionId,
  state,
];

export function itemsOptions(api: ApiClient, connectionId: string, state: ImportItemState) {
  return infiniteQueryOptions({
    queryKey: itemsKey(connectionId, state),
    queryFn: ({ pageParam }) =>
      api.connections.items({
        connectionId,
        state,
        ...(pageParam === undefined ? {} : { cursor: pageParam }),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    // Rows must not move under someone working through them.
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export type ItemAction =
  | { kind: "bind"; item: ImportItem; gameId: string }
  | { kind: "hide" | "unhide"; item: ImportItem };

/** What each action does to the two counts on the tabs. */
const SHIFT: Record<ItemAction["kind"], Counts> = {
  bind: { unmatched: -1, hidden: 0 },
  hide: { unmatched: -1, hidden: 1 },
  unhide: { unmatched: 1, hidden: -1 },
};

function shiftCounts(data: InfiniteData<ItemsPage>, by: Counts, sign: 1 | -1) {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      counts: {
        unmatched: Math.max(0, page.counts.unmatched + sign * by.unmatched),
        hidden: Math.max(0, page.counts.hidden + sign * by.hidden),
      },
    })),
  };
}

interface Place {
  page: number;
  index: number;
}

function takeOut(queryClient: QueryClient, key: unknown[], action: ItemAction): Place | undefined {
  let place: Place | undefined;
  queryClient.setQueryData<InfiniteData<ItemsPage>>(key, (data) => {
    if (!data) return data;
    const pages = data.pages.map((page, pageIndex) => {
      const index = page.items.findIndex(({ id }) => id === action.item.id);
      if (index === -1) return page;
      place = { page: pageIndex, index };
      return { ...page, items: page.items.filter(({ id }) => id !== action.item.id) };
    });
    return shiftCounts({ ...data, pages }, SHIFT[action.kind], 1);
  });
  return place;
}

/** Puts a row back where it was, whatever else changed in the list meanwhile. */
function putBack(queryClient: QueryClient, key: unknown[], action: ItemAction, place: Place) {
  queryClient.setQueryData<InfiniteData<ItemsPage>>(key, (data) => {
    if (!data) return data;
    const pages = data.pages.map((page, pageIndex) => {
      if (pageIndex !== place.page || page.items.some(({ id }) => id === action.item.id)) {
        return page;
      }
      const items = [...page.items];
      items.splice(Math.min(place.index, items.length), 0, action.item);
      return { ...page, items };
    });
    return shiftCounts({ ...data, pages }, SHIFT[action.kind], -1);
  });
}

/**
 * The row leaves at once and the server catches up. A refusal puts it back in its place and
 * says so at the bottom of the screen.
 */
export function useItemAction(connectionId: string, state: ImportItemState) {
  const { api, queryClient } = useApi();
  const reportFailed = useReportSaveFailed();
  const key = itemsKey(connectionId, state);

  return useMutation({
    mutationFn: async (action: ItemAction) => {
      const itemId = action.item.id;
      if (action.kind === "bind") await api.connections.bind({ itemId, gameId: action.gameId });
      else if (action.kind === "hide") await api.connections.hide({ itemId });
      else await api.connections.unhide({ itemId });
    },
    onMutate: async (action) => {
      // An answer on its way was read before this change, and would bring the row back.
      await queryClient.cancelQueries({ queryKey: key });
      return { place: takeOut(queryClient, key, action) };
    },
    onError: (_error, action, context) => {
      if (context?.place) putBack(queryClient, key, action, context.place);
      reportFailed();
    },
    onSuccess: (_data, action) => {
      // The other tab gained the row, or the collection gained the game.
      const other: ImportItemState = state === "unmatched" ? "hidden" : "unmatched";
      void queryClient.invalidateQueries({ queryKey: itemsKey(connectionId, other) });
      void queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
      if (action.kind === "bind") {
        reloadListsNextTime(queryClient);
        void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
      }
    },
  });
}
