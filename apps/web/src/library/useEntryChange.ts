import { applyEntryChange } from "@mainquest/domain";
import type { EntryChange, EntryState } from "@mainquest/domain";
import { useMutation, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { reloadDiary } from "../diary/queries.js";
import { useApi } from "../auth/session.js";
import {
  CATALOG_SEARCH_KEY,
  COUNTS_KEY,
  entryKey,
  isAddingToGrid,
  listKey,
  reloadListsNextTime,
  reloadOpenList,
  reloadOpenListsAfterAdding,
  reloadSpotlight,
  shownKey,
  type CatalogSearch,
  type LibraryCounts,
  type LibraryEntry,
  type LibraryPage,
} from "./queries.js";

type State = EntryState | null;

interface Tracked {
  /** What the server last agreed to, which a refused change falls back to. */
  confirmed: State;
  /** What the screen shows, which changes still on their way have already altered. */
  shown: State;
  /** Whether a change on its way made this game new to the collection. */
  wasAdded?: boolean;
  /** The whole record of a game being removed, which holds the note a state can't. */
  removed?: LibraryEntry | undefined;
}

const trackedByClient = new WeakMap<QueryClient, Map<string, Tracked>>();

function trackedFor(queryClient: QueryClient) {
  let tracked = trackedByClient.get(queryClient);
  if (!tracked) {
    tracked = new Map();
    trackedByClient.set(queryClient, tracked);
  }
  return tracked;
}

function countsAfter(counts: LibraryCounts, from: State, to: State): LibraryCounts {
  const next = { ...counts };
  if (from) {
    next[from.status] -= 1;
    next.all -= 1;
  }
  if (to) {
    next[to.status] += 1;
    next.all += 1;
  }
  return next;
}

function show(queryClient: QueryClient, gameId: string, from: State, to: State) {
  for (const { queryKey, state } of queryClient.getQueryCache().findAll({ queryKey: listKey })) {
    queryClient.setQueryData<InfiniteData<LibraryPage>>(queryKey, (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.flatMap((item) => {
                if (item.gameId !== gameId) return item;
                return to ? { ...item, ...to } : [];
              }),
            })),
          }
        : data,
    );
    // Writing counts as a fresh answer, and a list waiting to reload would then never reload:
    // one loaded before the first game was added would stay empty.
    if (state.isInvalidated) {
      void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
    }
  }
  queryClient.setQueryData<LibraryCounts>(COUNTS_KEY, (counts) =>
    counts ? countsAfter(counts, from, to) : counts,
  );
  // A game that has left the collection is new again wherever the catalog has found it.
  if (!to) {
    queryClient.setQueriesData<CatalogSearch>({ queryKey: CATALOG_SEARCH_KEY }, (found) =>
      found
        ? {
            ...found,
            games: found.games.map((game) =>
              game.id === gameId ? { ...game, entry: null } : game,
            ),
          }
        : found,
    );
  }
  queryClient.setQueryData<State>(shownKey(gameId), (shown) =>
    shown === undefined ? undefined : to,
  );
  queryClient.setQueryData<LibraryEntry>(entryKey(gameId), (entry) => {
    // Never loaded means nothing to correct, and made-up fields could pass for a real note.
    if (entry === undefined) return undefined;
    if (!to) return null;
    const now = new Date().toISOString();
    return {
      gameId,
      note: "",
      addedAt: now,
      updatedAt: now,
      playtime: null,
      trophies: [],
      ...entry,
      ...to,
    };
  });
}

const stateOf = ({ status, rating }: EntryState): EntryState => ({ status, rating });

interface EntryChangeOptions {
  gameId: string;
  entry: State;
  /** Told only when there is no one left on screen to show the refusal. */
  onFailed: () => void;
}

/**
 * The screen changes at once and the server catches up. Changes to one game go out one at
 * a time, so that the last choice is the one that stays, and a refused change falls back to
 * what the server last agreed to rather than to a value from another change on its way.
 */
export function useEntryChange({ gameId, entry, onFailed }: EntryChangeOptions) {
  const { api, queryClient } = useApi();
  const tracked = trackedFor(queryClient);
  const mutationKey = ["library", "set", gameId];
  const isLastChange = () => queryClient.isMutating({ mutationKey }) === 1;

  function moveTo(next: State) {
    const current = tracked.get(gameId);
    if (!current) return;
    show(queryClient, gameId, current.shown, next);
    current.shown = next;
  }

  return useMutation({
    mutationKey,
    scope: { id: mutationKey.join(":") },
    // No change at all means the game leaves the collection.
    mutationFn: async (change: EntryChange | null) => {
      if (change) return api.library.set({ gameId, ...change });
      await api.library.remove({ gameId });
      return null;
    },
    onMutate: async (change) => {
      // Whatever stops here has to run again, or a game just added never reaches the grid.
      const stoppedGrid = isAddingToGrid(queryClient);
      // An answer on its way was read before this change, and would write the old value back.
      // Cancelling first also means the cancelled request can't restore what it replaced.
      await Promise.all(
        [listKey, COUNTS_KEY, entryKey(gameId)].map((queryKey) =>
          queryClient.cancelQueries({ queryKey }),
        ),
      );
      if (!tracked.has(gameId)) {
        const state = entry && stateOf(entry);
        tracked.set(gameId, { confirmed: state, shown: state });
      }
      const current = tracked.get(gameId);
      if (current && stoppedGrid) current.wasAdded = true;
      if (current && !change) current.removed = queryClient.getQueryData(entryKey(gameId));
      const shown = current?.shown ?? null;
      moveTo(change ? (applyEntryChange(shown ?? undefined, change) ?? null) : null);
    },
    onSuccess: (saved) => {
      const current = tracked.get(gameId);
      if (!current) return;
      const wasNew = current.confirmed === null;
      current.confirmed = saved && stateOf(saved);
      if (!saved) current.removed = undefined;
      if (isLastChange()) moveTo(current.confirmed);
      if (wasNew && saved) current.wasAdded = true;
      // Lists loaded earlier either lack a game that is new or hold one that has gone.
      if (wasNew || !saved) reloadListsNextTime(queryClient);
    },
    onError: (_error, change) => {
      const current = tracked.get(gameId);
      if (current && isLastChange()) moveTo(current.confirmed);
      // Lists have already dropped the game and have nothing to put it back from, and the
      // record restored for it knows nothing of the note.
      if (!change) {
        reloadOpenList(queryClient);
        void queryClient.invalidateQueries({ queryKey: CATALOG_SEARCH_KEY });
        void queryClient.invalidateQueries({ queryKey: entryKey(gameId) });
      }
      onFailed();
    },
    onSettled: () => {
      if (!isLastChange()) return;
      const last = tracked.get(gameId);
      // The game stayed, and without the network nothing else can bring its note back.
      if (last?.removed && last.confirmed) {
        queryClient.setQueryData<LibraryEntry>(entryKey(gameId), {
          ...last.removed,
          ...last.confirmed,
        });
      }
      // Waits for the last change, which would otherwise cancel this request.
      if (last?.wasAdded) reloadOpenListsAfterAdding(queryClient);
      tracked.delete(gameId);
      void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
      reloadSpotlight(queryClient);
      // A status opens or closes a playthrough, and a rating goes to the diary.
      reloadDiary(queryClient);
    },
  });
}
