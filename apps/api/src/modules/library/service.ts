import type { LibraryEntry, LibraryItem, ViewSettings } from "@mainquest/contracts";
import {
  countEntries,
  deleteEntry,
  findEntry,
  findSpotlight,
  getUserSetting,
  insertEntry,
  listEntries,
  setUserSetting,
  updateEntry,
  updateEntryNote,
} from "@mainquest/db";
import type { Db, EntryListOptions, EntryPosition } from "@mainquest/db";
import { applyEntryChange } from "@mainquest/domain";
import type { EntryChange } from "@mainquest/domain";
import { imageUrl } from "../catalog/service.js";
import type { Catalog } from "../catalog/service.js";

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

function toEntry(row: NonNullable<ReturnType<typeof findEntry>>): LibraryEntry {
  return {
    gameId: row.gameId,
    status: row.status,
    rating: row.rating,
    note: row.note,
    addedAt: row.addedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type ListOptions = Omit<EntryListOptions, "after"> & { cursor?: string | undefined };

export function createLibrary(db: Db, catalog: Pick<Catalog, "hasGame">) {
  return {
    /** Answers `undefined` for a cursor this server could not have issued. */
    list(userId: string, { cursor, limit, ...options }: ListOptions) {
      const after = cursor === undefined ? undefined : decodeCursor(cursor);
      if (cursor !== undefined && after === undefined) return undefined;

      // One extra row tells whether there is anything after this page.
      const rows = listEntries(db, userId, { ...options, after, limit: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const items: LibraryItem[] = page.map((row) => ({
        gameId: row.gameId,
        name: row.name,
        releaseYear: row.releaseYear,
        coverUrl: imageUrl("covers", row.coverImageId),
        status: row.status,
        rating: row.rating,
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
      const { libraryView: view, showNames } = getUserSetting(db, userId);
      return { view, showNames };
    },

    setView(
      userId: string,
      { view, showNames }: { [K in keyof ViewSettings]?: ViewSettings[K] | undefined },
    ): ViewSettings {
      const saved = setUserSetting(db, userId, {
        ...(view === undefined ? {} : { libraryView: view }),
        ...(showNames === undefined ? {} : { showNames }),
      });
      return { view: saved.libraryView, showNames: saved.showNames };
    },

    entry(userId: string, gameId: string) {
      const row = findEntry(db, userId, gameId);
      return row ? toEntry(row) : null;
    },

    set(userId: string, gameId: string, change: EntryChange) {
      const current = findEntry(db, userId, gameId);
      if (!current && !catalog.hasGame(gameId)) return "game-not-found" as const;

      const next = applyEntryChange(current, change);
      if (!next) return "nothing-to-change" as const;
      if (!current) return toEntry(insertEntry(db, userId, gameId, next, new Date()));

      // Choosing what is already set changes nothing, so the game keeps its place in the
      // recently changed order.
      if (next.status === current.status && next.rating === current.rating) return toEntry(current);
      return toEntry(updateEntry(db, userId, gameId, next, new Date()));
    },

    /** Answers `undefined` if the game isn't in the collection. */
    setNote(userId: string, gameId: string, note: string) {
      const now = new Date();
      return updateEntryNote(db, userId, gameId, note, now) ? now.toISOString() : undefined;
    },

    remove(userId: string, gameId: string): boolean {
      return deleteEntry(db, userId, gameId);
    },
  };
}

export type Library = ReturnType<typeof createLibrary>;
