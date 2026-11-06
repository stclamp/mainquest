import { applyEntryChange } from "@mainquest/domain";
import type { EntryChange, EntryState } from "@mainquest/domain";
import { useMutation, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useApi } from "../auth/session.js";
import {
  COUNTS_KEY,
  entryKey,
  listKey,
  reloadListsNextTime,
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
  queryClient.setQueriesData<InfiniteData<LibraryPage>>({ queryKey: listKey }, (data) =>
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
  queryClient.setQueryData<LibraryCounts>(COUNTS_KEY, (counts) =>
    counts ? countsAfter(counts, from, to) : counts,
  );
  queryClient.setQueryData<LibraryEntry>(entryKey(gameId), (entry) => {
    // Never loaded means nothing to correct, and made-up fields could pass for a real note.
    if (entry === undefined) return undefined;
    if (!to) return null;
    const now = new Date().toISOString();
    return { gameId, note: "", addedAt: now, updatedAt: now, ...entry, ...to };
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
    mutationFn: (change: EntryChange) => api.library.set({ gameId, ...change }),
    onMutate: async (change) => {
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
      const shown = tracked.get(gameId)?.shown ?? null;
      moveTo(applyEntryChange(shown ?? undefined, change) ?? null);
    },
    onSuccess: (saved) => {
      const current = tracked.get(gameId);
      if (!current) return;
      const wasNew = current.confirmed === null;
      current.confirmed = stateOf(saved);
      if (isLastChange()) moveTo(current.confirmed);
      // A game new to the collection belongs in lists that were loaded without it.
      if (wasNew) reloadListsNextTime(queryClient);
    },
    onError: () => {
      const current = tracked.get(gameId);
      if (current && isLastChange()) moveTo(current.confirmed);
      onFailed();
    },
    onSettled: () => {
      if (!isLastChange()) return;
      tracked.delete(gameId);
      void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
    },
  });
}
