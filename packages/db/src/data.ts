import { randomUUIDv7 } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { inTransaction } from "./client.js";
import type { Db } from "./client.js";
import {
  activity,
  connection,
  dataImport,
  diaryEntry,
  game,
  gameExternalId,
  importItem,
  libraryEntry,
  playthrough,
  playtimeChange,
  playtimeSnapshot,
  user,
  userSetting,
} from "./schema.js";

// The export reads a page at a time, by the row's own number, so that the server can answer
// others between pages and a big collection never sits in memory twice.
const rowid = (table: SQLiteTable) => sql<number>`${table}.rowid`;

function page(table: SQLiteTable, after: number) {
  return { where: gt(rowid(table), after), order: asc(rowid(table)) };
}

/**
 * The owner filter of a paged read. The unary plus keeps SQLite off the owner's index: through it
 * every page would sort all of the owner's rows again, while along the row numbers a page is a
 * short walk from where the last one stopped.
 */
const ownedBy = (column: SQLiteColumn, value: string) => sql`+${column} = ${value}`;

/** Name and email of the account, for whoever reads the file. */
export function findAccount(db: Db, userId: string) {
  return db
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .get();
}

/**
 * The games a person's data points at, with their IGDB ID: those of the collection and those
 * an import matched. A game without an IGDB ID could not be found again, so it is left out.
 */
export function listExportGames(db: Db, userId: string) {
  const own = db
    .select({ gameId: libraryEntry.gameId })
    .from(libraryEntry)
    .where(eq(libraryEntry.userId, userId));
  const imported = db
    .select({ gameId: sql<string>`${importItem.gameId}` })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(and(eq(connection.userId, userId), sql`${importItem.gameId} is not null`));
  const ids = own.union(imported).as("ids");
  return db
    .select({ id: game.id, name: game.name, igdbId: gameExternalId.externalId })
    .from(ids)
    .innerJoin(game, eq(game.id, ids.gameId))
    .innerJoin(
      gameExternalId,
      and(eq(gameExternalId.gameId, game.id), eq(gameExternalId.provider, "igdb")),
    )
    .orderBy(asc(game.id))
    .all();
}

export function pageExportEntries(db: Db, userId: string, after: number, limit: number) {
  const { where, order } = page(libraryEntry, after);
  return db
    .select({
      rowid: rowid(libraryEntry),
      id: libraryEntry.id,
      gameId: libraryEntry.gameId,
      status: libraryEntry.status,
      rating: libraryEntry.rating,
      note: libraryEntry.note,
      addedAt: libraryEntry.addedAt,
      updatedAt: libraryEntry.updatedAt,
    })
    .from(libraryEntry)
    .where(and(ownedBy(libraryEntry.userId, userId), where))
    .orderBy(order)
    .limit(limit)
    .all();
}

/** Of entries already known to be the person's. */
export function listEntriesPlaythroughs(db: Db, entryIds: string[]) {
  if (entryIds.length === 0) return [];
  return db
    .select()
    .from(playthrough)
    .where(inArray(playthrough.entryId, entryIds))
    .orderBy(asc(playthrough.createdAt), asc(playthrough.id))
    .all();
}

/** Of entries already known to be the person's. */
export function listEntriesDiary(db: Db, entryIds: string[]) {
  if (entryIds.length === 0) return [];
  return db
    .select()
    .from(diaryEntry)
    .where(inArray(diaryEntry.entryId, entryIds))
    .orderBy(asc(diaryEntry.date), asc(diaryEntry.id))
    .all();
}

export function pageExportActivity(db: Db, userId: string, after: number, limit: number) {
  const { where, order } = page(activity, after);
  return db
    .select({
      rowid: rowid(activity),
      gameId: libraryEntry.gameId,
      kind: activity.kind,
      date: activity.date,
      value: activity.value,
      provider: activity.provider,
      at: activity.at,
    })
    .from(activity)
    .leftJoin(libraryEntry, eq(libraryEntry.id, activity.entryId))
    .where(and(ownedBy(activity.userId, userId), where))
    .orderBy(order)
    .limit(limit)
    .all();
}

export function listExportConnections(db: Db, userId: string) {
  return db
    .select()
    .from(connection)
    .where(eq(connection.userId, userId))
    .orderBy(asc(connection.createdAt), asc(connection.id))
    .all();
}

/** Of a connection already known to be the person's. */
export function pageExportItems(db: Db, connectionId: string, after: number, limit: number) {
  const { where, order } = page(importItem, after);
  return db
    .select({ rowid: rowid(importItem), item: importItem })
    .from(importItem)
    .where(and(ownedBy(importItem.connectionId, connectionId), where))
    .orderBy(order)
    .limit(limit)
    .all();
}

/** Of a connection already known to be the person's. */
export function pageExportSnapshots(db: Db, connectionId: string, after: number, limit: number) {
  const { where, order } = page(playtimeSnapshot, after);
  return db
    .select({ rowid: rowid(playtimeSnapshot), snapshot: playtimeSnapshot })
    .from(playtimeSnapshot)
    .where(and(ownedBy(playtimeSnapshot.connectionId, connectionId), where))
    .orderBy(order)
    .limit(limit)
    .all();
}

/** Of a connection already known to be the person's. */
export function pageExportChanges(db: Db, connectionId: string, after: number, limit: number) {
  const { where, order } = page(playtimeChange, after);
  return db
    .select({ rowid: rowid(playtimeChange), change: playtimeChange })
    .from(playtimeChange)
    .where(and(ownedBy(playtimeChange.connectionId, connectionId), where))
    .orderBy(order)
    .limit(limit)
    .all();
}

/** The games of a store's import with their names, for the table of hours. */
export function listItemNames(db: Db, connectionId: string): Map<string, string> {
  const rows = db
    .select({ externalId: importItem.externalId, name: importItem.name })
    .from(importItem)
    .where(eq(importItem.connectionId, connectionId))
    .all();
  return new Map(rows.map(({ externalId, name }) => [externalId, name]));
}

/** Nothing for an import to collide with: no games and no live connection. */
export function isLibraryEmpty(db: Db, userId: string): boolean {
  const entry = db
    .select({ id: libraryEntry.id })
    .from(libraryEntry)
    .where(eq(libraryEntry.userId, userId))
    .limit(1)
    .get();
  if (entry) return false;
  const live = db
    .select({ id: connection.id })
    .from(connection)
    .where(and(eq(connection.userId, userId), ne(connection.status, "disconnected")))
    .limit(1)
    .get();
  return live === undefined;
}

export type DataImportRow = typeof dataImport.$inferSelect;

export function insertDataImport(db: Db, userId: string, total: number, now: Date): string {
  const id = randomUUIDv7();
  db.insert(dataImport).values({ id, userId, status: "running", total, createdAt: now }).run();
  return id;
}

export function findLatestDataImport(db: Db, userId: string): DataImportRow | undefined {
  return db
    .select()
    .from(dataImport)
    .where(eq(dataImport.userId, userId))
    .orderBy(desc(dataImport.createdAt), desc(dataImport.id))
    .limit(1)
    .get();
}

export function findDataImport(db: Db, userId: string, id: string): DataImportRow | undefined {
  return db
    .select()
    .from(dataImport)
    .where(and(eq(dataImport.userId, userId), eq(dataImport.id, id)))
    .get();
}

export function updateDataImport(
  db: Db,
  userId: string,
  id: string,
  change: Partial<
    Pick<DataImportRow, "status" | "done" | "imported" | "missing" | "error" | "finishedAt">
  >,
): void {
  db.update(dataImport)
    .set(change)
    .where(and(eq(dataImport.userId, userId), eq(dataImport.id, id)))
    .run();
}

// One insert per this many rows: well under SQLite's limit of bound values.
const INSERT_BATCH = 500;

function insertMany<T extends SQLiteTable>(db: Db, table: T, rows: T["$inferInsert"][]): void {
  for (let start = 0; start < rows.length; start += INSERT_BATCH) {
    db.insert(table)
      .values(rows.slice(start, start + INSERT_BATCH))
      .run();
  }
}

export interface ImportedSettings {
  libraryView: "grid6" | "grid5" | "list";
  showNames: boolean;
  diaryView: "feed" | "calendar";
  timeZone: string | null;
  language: (typeof userSetting.$inferSelect)["language"];
}

export interface ImportedEntry {
  gameId: string;
  status: (typeof libraryEntry.$inferInsert)["status"];
  rating: number | null;
  note: string;
  addedAt: Date;
  updatedAt: Date;
  playthroughs: Omit<typeof playthrough.$inferInsert, "id" | "entryId" | "autoOn">[];
  diary: Omit<typeof diaryEntry.$inferInsert, "id" | "entryId">[];
}

export interface ImportedActivity {
  /** Empty for an import, which is about many games. */
  gameId: string | null;
  kind: (typeof activity.$inferInsert)["kind"];
  date: string;
  value: string;
  provider: "steam" | "psn" | "xbox" | "epic" | null;
  at: Date;
}

export interface ImportedConnection {
  provider: "steam" | "psn" | "xbox" | "epic";
  externalId: string | null;
  profileInput: string;
  displayName: string | null;
  live: boolean;
  createdAt: Date;
  syncedAt: Date | null;
  items: Omit<typeof importItem.$inferInsert, "id" | "connectionId" | "achievementsCheckedAt">[];
  snapshots: Omit<typeof playtimeSnapshot.$inferInsert, "connectionId">[];
  changes: Omit<typeof playtimeChange.$inferInsert, "connectionId">[];
}

export interface ImportedData {
  settings: ImportedSettings;
  entries: ImportedEntry[];
  activity: ImportedActivity[];
  connections: ImportedConnection[];
}

/**
 * Writes a person's whole move at once: either everything is there afterwards or nothing is,
 * so a failed import leaves an empty collection to try again with. Live connections come back
 * waiting for their first sync, and their IDs are returned for the caller to queue it.
 */
export function writeImportedData(
  db: Db,
  userId: string,
  data: ImportedData,
): { id: string; provider: "steam" | "psn" | "xbox" | "epic" }[] {
  return inTransaction(db, () => {
    db.insert(userSetting)
      .values({ userId, ...data.settings })
      .onConflictDoUpdate({ target: userSetting.userId, set: data.settings })
      .run();

    const entryOf = new Map<string, string>();
    const entries: (typeof libraryEntry.$inferInsert)[] = [];
    const playthroughs: (typeof playthrough.$inferInsert)[] = [];
    const notes: (typeof diaryEntry.$inferInsert)[] = [];
    for (const { playthroughs: runs, diary, ...entry } of data.entries) {
      // Two entries of one game in a file could only come from a hand edit; the first wins.
      if (entryOf.has(entry.gameId)) continue;
      const id = randomUUIDv7();
      entryOf.set(entry.gameId, id);
      entries.push({ ...entry, id, userId });
      for (const run of runs) playthroughs.push({ ...run, id: randomUUIDv7(), entryId: id });
      for (const note of diary) notes.push({ ...note, id: randomUUIDv7(), entryId: id });
    }
    insertMany(db, libraryEntry, entries);
    insertMany(db, playthrough, playthroughs);
    insertMany(db, diaryEntry, notes);

    insertMany(
      db,
      activity,
      data.activity.flatMap(({ gameId, ...event }) => {
        const entryId = gameId === null ? null : entryOf.get(gameId);
        // An event of a game that stayed behind has nothing left to tell of.
        if (entryId === undefined) return [];
        return [{ ...event, id: randomUUIDv7(), userId, entryId }];
      }),
    );

    const live: { id: string; provider: "steam" | "psn" | "xbox" | "epic" }[] = [];
    for (const { items, snapshots, changes, live: isLive, ...fields } of data.connections) {
      const id = randomUUIDv7();
      db.insert(connection)
        .values({ ...fields, id, userId, status: isLive ? "pending" : "disconnected" })
        .run();
      if (isLive) live.push({ id, provider: fields.provider });

      insertMany(
        db,
        importItem,
        items.map((item) => ({ ...item, id: randomUUIDv7(), connectionId: id })),
      );
      for (const item of items) {
        if (item.gameId === null || item.gameId === undefined) continue;
        db.insert(gameExternalId)
          .values({ gameId: item.gameId, provider: fields.provider, externalId: item.externalId })
          .onConflictDoNothing()
          .run();
      }
      insertMany(
        db,
        playtimeSnapshot,
        snapshots.map((snapshot) => ({ ...snapshot, connectionId: id })),
      );
      insertMany(
        db,
        playtimeChange,
        changes.map((change) => ({ ...change, connectionId: id })),
      );
    }
    return live;
  });
}
