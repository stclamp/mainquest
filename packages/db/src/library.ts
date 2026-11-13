import { randomUUIDv7 } from "node:crypto";
import { and, count, desc, eq, inArray, isNotNull, ne, notInArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Db } from "./client.js";
import { playedMinutes } from "./connections.js";
import { noteMinutes } from "./diary.js";
import { game, libraryEntry } from "./schema.js";

type Status = (typeof libraryEntry.$inferSelect)["status"];
type Sort = "recent" | "name" | "rating" | "playtime" | "year" | "added";

export interface EntryFields {
  status: Status;
  rating: number | null;
}

/** Where a page of the list stopped: the sort value of the last row, then its ID. */
export interface EntryPosition {
  value: string | number | null;
  id: string;
}

export interface EntryListOptions {
  status?: Status | undefined;
  sort: Sort;
  q?: string | undefined;
  after?: EntryPosition | undefined;
  limit: number;
}

const SORTS: Record<Sort, { key: SQL; ascending: boolean }> = {
  recent: { key: sql`${libraryEntry.updatedAt}`, ascending: false },
  name: { key: sql`title_sort_key(${game.name})`, ascending: true },
  rating: { key: sql`${libraryEntry.rating}`, ascending: false },
  // The same hours as under a cover: imported ones, or else what the person wrote down. Never
  // played counts as no hours, so it goes last.
  playtime: {
    key: sql`coalesce(${playedMinutes(libraryEntry.userId, libraryEntry.gameId)}, ${noteMinutes(libraryEntry.id)})`,
    ascending: false,
  },
  year: { key: sql`${game.releaseYear}`, ascending: false },
  added: { key: sql`${libraryEntry.addedAt}`, ascending: false },
};

/** Rows that come after `after`. Rows with no sort value always come last. */
function afterPosition(key: SQL, ascending: boolean, after: EntryPosition) {
  const beyond = (column: SQL | typeof libraryEntry.id, value: string | number) =>
    ascending ? sql`${column} > ${value}` : sql`${column} < ${value}`;
  const beyondId = beyond(libraryEntry.id, after.id);

  if (after.value === null) return and(sql`${key} is null`, beyondId);
  return or(
    beyond(key, after.value),
    and(sql`${key} = ${after.value}`, beyondId),
    sql`${key} is null`,
  );
}

/**
 * Paged by position, not by offset: rows that move while someone scrolls then can't push
 * others across a page boundary, which would show them twice or skip them.
 */
export function listEntries(db: Db, userId: string, options: EntryListOptions) {
  const { status, sort, q, after, limit } = options;
  const { key, ascending } = SORTS[sort];
  const direction = ascending ? sql`asc` : sql`desc`;

  return db
    .select({
      id: libraryEntry.id,
      gameId: libraryEntry.gameId,
      status: libraryEntry.status,
      rating: libraryEntry.rating,
      name: game.name,
      releaseYear: game.releaseYear,
      coverImageId: game.coverImageId,
      sortValue: sql<string | number | null>`${key}`,
    })
    .from(libraryEntry)
    .innerJoin(game, eq(libraryEntry.gameId, game.id))
    .where(
      and(
        eq(libraryEntry.userId, userId),
        status === undefined ? undefined : eq(libraryEntry.status, status),
        q === undefined
          ? undefined
          : sql`instr(unicode_lower(${game.name}), unicode_lower(${q})) > 0`,
        after === undefined ? undefined : afterPosition(key, ascending, after),
      ),
    )
    .orderBy(sql`${key} is null`, sql`${key} ${direction}`, sql`${libraryEntry.id} ${direction}`)
    .limit(limit)
    .all();
}

export function countEntries(db: Db, userId: string): Partial<Record<Status, number>> {
  const rows = db
    .select({ status: libraryEntry.status, total: count() })
    .from(libraryEntry)
    .where(eq(libraryEntry.userId, userId))
    .groupBy(libraryEntry.status)
    .all();
  return Object.fromEntries(rows.map(({ status, total }) => [status, total]));
}

const ownEntry = (userId: string, gameId: string) =>
  and(eq(libraryEntry.userId, userId), eq(libraryEntry.gameId, gameId));

export function findEntry(db: Db, userId: string, gameId: string) {
  return db.select().from(libraryEntry).where(ownEntry(userId, gameId)).get();
}

/** The game someone is most likely in the middle of, among those with a picture to show. */
export function findSpotlight(db: Db, userId: string) {
  return db
    .select({
      gameId: game.id,
      name: game.name,
      backgroundImageId: game.backgroundImageId,
      logoImageId: game.logoImageId,
    })
    .from(libraryEntry)
    .innerJoin(game, eq(libraryEntry.gameId, game.id))
    .where(
      and(
        eq(libraryEntry.userId, userId),
        eq(libraryEntry.status, "playing"),
        isNotNull(game.backgroundImageId),
      ),
    )
    .orderBy(desc(libraryEntry.updatedAt))
    .limit(1)
    .get();
}

export function findEntries(db: Db, userId: string, gameIds: string[]) {
  return db
    .select()
    .from(libraryEntry)
    .where(and(eq(libraryEntry.userId, userId), inArray(libraryEntry.gameId, gameIds)))
    .all();
}

export function insertEntry(
  db: Db,
  userId: string,
  gameId: string,
  fields: EntryFields,
  now: Date,
) {
  return db
    .insert(libraryEntry)
    .values({ ...fields, id: randomUUIDv7(), userId, gameId, addedAt: now, updatedAt: now })
    .returning()
    .get();
}

export function updateEntry(
  db: Db,
  userId: string,
  gameId: string,
  fields: EntryFields,
  now: Date,
) {
  return db
    .update(libraryEntry)
    .set({ ...fields, updatedAt: now })
    .where(ownEntry(userId, gameId))
    .returning()
    .get();
}

/** Answers with whether the game was in the collection at all. */
export function updateEntryNote(
  db: Db,
  userId: string,
  gameId: string,
  note: string,
  now: Date,
): boolean {
  const { changes } = db
    .update(libraryEntry)
    .set({ note, updatedAt: now })
    .where(ownEntry(userId, gameId))
    .run();
  return changes > 0;
}

/**
 * Files an imported game as unsorted, unless it is in the collection already: what the person
 * set there stays, and so does its place in the recently changed order.
 */
export function insertEntryIfMissing(db: Db, userId: string, gameId: string, now: Date): boolean {
  return (
    db
      .insert(libraryEntry)
      .values({
        id: randomUUIDv7(),
        userId,
        gameId,
        status: "unsorted",
        rating: null,
        addedAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run().changes > 0
  );
}

/** Answers with whether the game was in the collection at all. */
export function deleteEntry(db: Db, userId: string, gameId: string): boolean {
  return db.delete(libraryEntry).where(ownEntry(userId, gameId)).run().changes > 0;
}

/** Chosen one by one, or every game under a filter apart from those taken back out. */
export type EntrySelection =
  { gameIds: string[] } | { status: Status | undefined; except: string[] };

function selected(userId: string, selection: EntrySelection) {
  if ("gameIds" in selection) {
    return and(eq(libraryEntry.userId, userId), inArray(libraryEntry.gameId, selection.gameIds));
  }
  return and(
    eq(libraryEntry.userId, userId),
    selection.status === undefined ? undefined : eq(libraryEntry.status, selection.status),
    selection.except.length === 0 ? undefined : notInArray(libraryEntry.gameId, selection.except),
  );
}

/**
 * Gives every selected game one status and answers with the games that changed. Games that
 * already have it keep their place in the recently changed order, as with a change of one game.
 */
export function updateSelectedStatus(
  db: Db,
  userId: string,
  selection: EntrySelection,
  status: Status,
  now: Date,
): string[] {
  return db
    .update(libraryEntry)
    .set({ status, updatedAt: now })
    .where(and(selected(userId, selection), ne(libraryEntry.status, status)))
    .returning({ gameId: libraryEntry.gameId })
    .all()
    .map(({ gameId }) => gameId);
}

/** Removes the selected games and answers with the IDs of those that were there. */
export function deleteSelectedEntries(db: Db, userId: string, selection: EntrySelection): string[] {
  return db
    .delete(libraryEntry)
    .where(selected(userId, selection))
    .returning({ gameId: libraryEntry.gameId })
    .all()
    .map(({ gameId }) => gameId);
}

/** The covers of a person's games, in the order the list opens with. */
export function listCoverIds(db: Db, userId: string): string[] {
  const { key } = SORTS.recent;
  return db
    .select({ coverImageId: game.coverImageId })
    .from(libraryEntry)
    .innerJoin(game, eq(libraryEntry.gameId, game.id))
    .where(and(eq(libraryEntry.userId, userId), isNotNull(game.coverImageId)))
    .orderBy(sql`${key} desc`, sql`${libraryEntry.id} desc`)
    .all()
    .flatMap(({ coverImageId }) => (coverImageId === null ? [] : [coverImageId]));
}
