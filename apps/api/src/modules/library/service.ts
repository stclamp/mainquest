import type {
  ConnectionProvider,
  LibraryEntry,
  LibraryItem,
  LibrarySelection,
  LibraryStatus,
  ViewSettings,
} from "@mainquest/contracts";
import {
  countEntries,
  deleteEntry,
  deleteSelectedEntries,
  findEntry,
  findSpotlight,
  getUserSetting,
  inTransaction,
  insertEntry,
  insertEntryIfMissing,
  listEntries,
  setUserSetting,
  updateEntry,
  updateEntryNote,
  updateSelectedStatus,
} from "@mainquest/db";
import type { Db, EntryListOptions, EntryPosition, EntrySelection } from "@mainquest/db";
import { applyEntryChange } from "@mainquest/domain";
import type { EntryChange } from "@mainquest/domain";
import { imageUrl } from "../catalog/service.js";
import type { Catalog } from "../catalog/service.js";
import type { ImportRecords } from "../connections/imports.js";
import type { Diary } from "../diary/service.js";

const encodeCursor = (position: EntryPosition) =>
  Buffer.from(JSON.stringify([position.value, position.id])).toString("base64url");

function decodeCursor(cursor: string): EntryPosition | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (!Array.isArray(parsed)) return undefined;
    const [value, id] = parsed as unknown[];
    const isValue = value === null || typeof value === "string" || typeof value === "number";
    return isValue && typeof id === "string" ? { value, id } : undefined;
  } catch {
    return undefined;
  }
}

type EntryRow = NonNullable<ReturnType<typeof findEntry>>;
type Playtime = LibraryEntry["playtime"];
type Trophies = LibraryEntry["trophies"];

function toEntry(row: EntryRow, playtime: Playtime, trophies: Trophies): LibraryEntry {
  return {
    gameId: row.gameId,
    status: row.status,
    rating: row.rating,
    note: row.note,
    addedAt: row.addedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    playtime,
    trophies,
  };
}

const toSelection = (selection: LibrarySelection): EntrySelection =>
  "ids" in selection
    ? { gameIds: selection.ids }
    : { status: selection.filter.status, except: selection.except ?? [] };

type ListOptions = Omit<EntryListOptions, "after"> & { cursor?: string | undefined };

type DiaryHooks = Pick<
  Diary,
  "onAdded" | "onStatusChanged" | "onRated" | "onImported" | "noteMinutes"
>;

export function createLibrary(
  db: Db,
  catalog: Pick<Catalog, "hasGame">,
  imports: ImportRecords,
  diary: DiaryHooks,
) {
  /** Imported hours, or else the minutes of the person's own notes: the two never add up. */
  const playtimeOf = (userId: string, gameId: string): Playtime => {
    const imported = imports.gamePlaytime(userId, gameId);
    if (imported && imported.minutes > 0) return { ...imported, fromDiary: false };
    const noted = diary.noteMinutes(userId, [gameId]).get(gameId);
    // The services stay listed at their zero minutes: the game is still an imported one.
    if (noted !== undefined) {
      return { minutes: noted, since: null, bySource: imported?.bySource ?? [], fromDiary: true };
    }
    return imported ? { ...imported, fromDiary: false } : null;
  };
  const entryOf = (userId: string, row: EntryRow) =>
    toEntry(row, playtimeOf(userId, row.gameId), imports.gameTrophies(userId, row.gameId));

  function setEntry(userId: string, gameId: string, change: EntryChange) {
    const current = findEntry(db, userId, gameId);
    if (!current && !catalog.hasGame(gameId)) return "game-not-found" as const;

    const next = applyEntryChange(current, change);
    if (!next) return "nothing-to-change" as const;
    if (!current) {
      const added = insertEntry(db, userId, gameId, next, new Date());
      imports.onAdded(userId, gameId);
      diary.onAdded(userId, gameId, next.status);
      if (next.rating !== null) diary.onRated(userId, gameId, next.rating);
      return entryOf(userId, added);
    }

    // Choosing what is already set changes nothing, so the game keeps its place in the
    // recently changed order.
    if (next.status === current.status && next.rating === current.rating) {
      return entryOf(userId, current);
    }
    const updated = updateEntry(db, userId, gameId, next, new Date());
    if (next.status !== current.status) diary.onStatusChanged(userId, gameId, next.status);
    if (next.rating !== current.rating) diary.onRated(userId, gameId, next.rating);
    return entryOf(userId, updated);
  }

  return {
    /** Answers `undefined` for a cursor this server could not have issued. */
    list(userId: string, { cursor, limit, ...options }: ListOptions) {
      const after = cursor === undefined ? undefined : decodeCursor(cursor);
      if (cursor !== undefined && after === undefined) return undefined;

      // One extra row tells whether there is anything after this page.
      const rows = listEntries(db, userId, { ...options, after, limit: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const gameIds = page.map(({ gameId }) => gameId);
      const minutes = imports.minutesByGame(userId, gameIds);
      const services = imports.servicesByGame(userId, gameIds);
      const noted = diary.noteMinutes(userId, gameIds);
      const items: LibraryItem[] = page.map((row) => ({
        gameId: row.gameId,
        name: row.name,
        releaseYear: row.releaseYear,
        coverUrl: imageUrl("covers", row.coverImageId),
        status: row.status,
        rating: row.rating,
        // Never played says nothing worth showing, the same as not imported. Without imported
        // hours, the person's own notes count.
        minutes:
          (minutes.get(row.gameId) ?? 0) > 0
            ? (minutes.get(row.gameId) ?? null)
            : (noted.get(row.gameId) ?? null),
        imported: minutes.has(row.gameId),
        services: services.get(row.gameId) ?? [],
      }));

      return {
        items,
        nextCursor:
          rows.length > limit && last ? encodeCursor({ value: last.sortValue, id: last.id }) : null,
      };
    },

    counts(userId: string) {
      const byStatus = countEntries(db, userId);
      const { unsorted = 0, playing = 0, completed = 0, want = 0, dropped = 0 } = byStatus;
      return {
        all: unsorted + playing + completed + want + dropped,
        unsorted,
        playing,
        completed,
        want,
        dropped,
      };
    },

    spotlight(userId: string) {
      const row = findSpotlight(db, userId);
      const backgroundUrl = row ? imageUrl("backgrounds", row.backgroundImageId) : null;
      if (!row || backgroundUrl === null) return null;
      return {
        gameId: row.gameId,
        name: row.name,
        backgroundUrl,
        logoUrl: imageUrl("logos", row.logoImageId),
      };
    },

    view(userId: string): ViewSettings {
      const { libraryView: view, showNames, diaryView } = getUserSetting(db, userId);
      return { view, showNames, diaryView };
    },

    setView(
      userId: string,
      { view, showNames, diaryView }: { [K in keyof ViewSettings]?: ViewSettings[K] | undefined },
    ): ViewSettings {
      const saved = setUserSetting(db, userId, {
        ...(view === undefined ? {} : { libraryView: view }),
        ...(showNames === undefined ? {} : { showNames }),
        ...(diaryView === undefined ? {} : { diaryView }),
      });
      return { view: saved.libraryView, showNames: saved.showNames, diaryView: saved.diaryView };
    },

    entry(userId: string, gameId: string) {
      const row = findEntry(db, userId, gameId);
      return row ? entryOf(userId, row) : null;
    },

    set(userId: string, gameId: string, change: EntryChange) {
      // The status and what follows from it in the diary are written together or not at all.
      return inTransaction(db, () => setEntry(userId, gameId, change));
    },

    /** Answers `undefined` if the game isn't in the collection. */
    setNote(userId: string, gameId: string, note: string) {
      const now = new Date();
      return updateEntryNote(db, userId, gameId, note, now) ? now.toISOString() : undefined;
    },

    remove(userId: string, gameId: string): boolean {
      const removed = deleteEntry(db, userId, gameId);
      if (removed) imports.onRemoved(userId, gameId);
      return removed;
    },

    /** Answers with how many games changed; those that had the status already don't count. */
    bulkSetStatus(
      userId: string,
      selection: LibrarySelection,
      status: Exclude<LibraryStatus, "unsorted">,
    ): number {
      return inTransaction(db, () => {
        const changed = updateSelectedStatus(
          db,
          userId,
          toSelection(selection),
          status,
          new Date(),
        );
        for (const gameId of changed) diary.onStatusChanged(userId, gameId, status);
        return changed.length;
      });
    },

    /** Answers with how many games left the collection. */
    bulkRemove(userId: string, selection: LibrarySelection): number {
      const removed = deleteSelectedEntries(db, userId, toSelection(selection));
      imports.onManyRemoved(userId, removed);
      return removed.length;
    },

    /**
     * Files an imported game as unsorted, or leaves it as it is if it is there already. Answers
     * whether the game is new to the collection.
     */
    addImported(userId: string, gameId: string): boolean {
      return insertEntryIfMissing(db, userId, gameId, new Date());
    },

    /** New games from an import go to the diary as one line, however many there are. */
    countImported(userId: string, provider: ConnectionProvider, added: number): void {
      if (added > 0) diary.onImported(userId, provider, added);
    },
  };
}

export type Library = ReturnType<typeof createLibrary>;
