import { randomUUIDv7 } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  activity,
  achievement,
  achievementEarned,
  achievementSummary,
  connection,
  diaryEntry,
  game,
  importItem,
  libraryEntry,
  playthrough,
  playtimeSnapshot,
} from "./schema.js";

export type PlaythroughRow = typeof playthrough.$inferSelect;
export type PlaythroughResultValue = PlaythroughRow["result"];
export type DiaryEntryRow = typeof diaryEntry.$inferSelect;
export type ActivityKind = (typeof activity.$inferSelect)["kind"];

export interface PlaythroughFields {
  platform: string | null;
  startedOn: string | null;
  finishedOn: string | null;
  result: PlaythroughResultValue;
  note: string;
}

export interface DiaryFields {
  date: string;
  minutes: number | null;
  platform: string | null;
  text: string;
}

/** The person's own entry of a game, which everything in the diary hangs off. */
export function findEntryRef(db: Db, userId: string, gameId: string) {
  return db
    .select({ id: libraryEntry.id, gameId: libraryEntry.gameId })
    .from(libraryEntry)
    .where(and(eq(libraryEntry.userId, userId), eq(libraryEntry.gameId, gameId)))
    .get();
}

/** Entries of one person, for checking a row of theirs by its entry. */
const ownEntry = (userId: string, column: AnyColumn) =>
  inArray(
    column,
    sql`(select ${libraryEntry.id} from ${libraryEntry} where ${libraryEntry.userId} = ${userId})`,
  );

export function listPlaythroughs(db: Db, userId: string, entryId: string): PlaythroughRow[] {
  return db
    .select()
    .from(playthrough)
    .where(and(eq(playthrough.entryId, entryId), ownEntry(userId, playthrough.entryId)))
    .all();
}

/** A playthrough of the person with the game it belongs to, or undefined for someone else's. */
export function findPlaythrough(db: Db, userId: string, id: string) {
  return db
    .select({ row: playthrough, gameId: libraryEntry.gameId })
    .from(playthrough)
    .innerJoin(libraryEntry, eq(libraryEntry.id, playthrough.entryId))
    .where(and(eq(playthrough.id, id), eq(libraryEntry.userId, userId)))
    .get();
}

export function insertPlaythrough(
  db: Db,
  entryId: string,
  fields: PlaythroughFields & { autoOn?: string | null },
  now: Date,
): PlaythroughRow {
  return db
    .insert(playthrough)
    .values({ autoOn: null, ...fields, id: randomUUIDv7(), entryId, createdAt: now })
    .returning()
    .get();
}

export function changePlaythrough(
  db: Db,
  userId: string,
  id: string,
  change: Partial<PlaythroughFields> & { autoOn?: string | null },
): PlaythroughRow | undefined {
  return db
    .update(playthrough)
    .set(change)
    .where(and(eq(playthrough.id, id), ownEntry(userId, playthrough.entryId)))
    .returning()
    .get();
}

export function removePlaythrough(db: Db, userId: string, id: string): void {
  db.delete(playthrough)
    .where(and(eq(playthrough.id, id), ownEntry(userId, playthrough.entryId)))
    .run();
}

export function findDiaryEntry(db: Db, userId: string, id: string) {
  return db
    .select({ row: diaryEntry, gameId: libraryEntry.gameId })
    .from(diaryEntry)
    .innerJoin(libraryEntry, eq(libraryEntry.id, diaryEntry.entryId))
    .where(and(eq(diaryEntry.id, id), eq(libraryEntry.userId, userId)))
    .get();
}

export function insertDiaryEntry(db: Db, entryId: string, fields: DiaryFields, now: Date) {
  return db
    .insert(diaryEntry)
    .values({ ...fields, id: randomUUIDv7(), entryId, createdAt: now, updatedAt: now })
    .returning()
    .get();
}

export function changeDiaryEntry(
  db: Db,
  userId: string,
  id: string,
  fields: DiaryFields,
  now: Date,
): DiaryEntryRow | undefined {
  return db
    .update(diaryEntry)
    .set({ ...fields, updatedAt: now })
    .where(and(eq(diaryEntry.id, id), ownEntry(userId, diaryEntry.entryId)))
    .returning()
    .get();
}

export function removeDiaryEntry(db: Db, userId: string, id: string): void {
  db.delete(diaryEntry)
    .where(and(eq(diaryEntry.id, id), ownEntry(userId, diaryEntry.entryId)))
    .run();
}

/**
 * Minutes from the person's own notes inside a query of the collection, for ordering. Nothing
 * written gives null.
 */
export const noteMinutes = (entryId: AnyColumn) =>
  sql<number | null>`(select nullif(sum(${diaryEntry.minutes}), 0) from ${diaryEntry}
    where ${diaryEntry.entryId} = ${entryId})`;

/** Minutes the person wrote down per game, for the games that have any. */
export function sumNoteMinutes(db: Db, userId: string, gameIds: string[]): Map<string, number> {
  if (gameIds.length === 0) return new Map();
  const rows = db
    .select({
      gameId: libraryEntry.gameId,
      minutes: sql<number>`sum(${diaryEntry.minutes})`.mapWith(Number),
    })
    .from(diaryEntry)
    .innerJoin(libraryEntry, eq(libraryEntry.id, diaryEntry.entryId))
    .where(
      and(
        eq(libraryEntry.userId, userId),
        inArray(libraryEntry.gameId, gameIds),
        isNotNull(diaryEntry.minutes),
      ),
    )
    .groupBy(libraryEntry.gameId)
    .all();
  return new Map(rows.filter(({ minutes }) => minutes > 0).map((r) => [r.gameId, r.minutes]));
}

export function insertActivity(
  db: Db,
  values: {
    userId: string;
    entryId: string | null;
    kind: ActivityKind;
    date: string;
    value: string;
    provider?: "steam" | "psn" | "xbox" | "epic" | null;
  },
  now: Date,
): void {
  db.insert(activity)
    .values({ provider: null, ...values, id: randomUUIDv7(), at: now })
    .run();
}

/** One rating a day per game: the latest press counts, and clearing the rating takes it away. */
export function replaceDayRating(
  db: Db,
  userId: string,
  entryId: string,
  date: string,
  rating: number | null,
  now: Date,
): void {
  db.delete(activity)
    .where(
      and(
        eq(activity.userId, userId),
        eq(activity.entryId, entryId),
        eq(activity.kind, "rated"),
        eq(activity.date, date),
      ),
    )
    .run();
  if (rating !== null) {
    insertActivity(db, { userId, entryId, kind: "rated", date, value: String(rating) }, now);
  }
}

/** New games from an import on one day, added up over the portions of the run. */
export function addImportedCount(
  db: Db,
  userId: string,
  provider: "steam" | "psn" | "xbox" | "epic",
  date: string,
  added: number,
  now: Date,
): void {
  if (added <= 0) return;
  const existing = db
    .select({ id: activity.id, value: activity.value })
    .from(activity)
    .where(
      and(
        eq(activity.userId, userId),
        eq(activity.kind, "imported"),
        eq(activity.provider, provider),
        eq(activity.date, date),
      ),
    )
    .get();
  if (existing) {
    db.update(activity)
      .set({ value: String(Number(existing.value) + added), at: now })
      .where(eq(activity.id, existing.id))
      .run();
  } else {
    insertActivity(
      db,
      { userId, entryId: null, kind: "imported", date, value: String(added), provider },
      now,
    );
  }
}

// —— The diary feed: every source for a range of days, put together by the module. ——

export interface FeedRange {
  /** Inclusive days, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Only this game, for its own page. */
  gameId?: string | undefined;
}

const gameColumns = {
  gameId: game.id,
  name: game.name,
  coverImageId: game.coverImageId,
  platforms: game.platforms,
};

const entryOfGame = (userId: string, gameId: string | undefined) =>
  and(eq(libraryEntry.userId, userId), gameId === undefined ? undefined : eq(game.id, gameId));

export function listFeedPlaythroughs(db: Db, userId: string, range: FeedRange) {
  const inRange = (column: AnyColumn) => and(gte(column, range.from), lte(column, range.to));
  return db
    .select({ row: playthrough, ...gameColumns })
    .from(playthrough)
    .innerJoin(libraryEntry, eq(libraryEntry.id, playthrough.entryId))
    .innerJoin(game, eq(game.id, libraryEntry.gameId))
    .where(
      and(
        entryOfGame(userId, range.gameId),
        or(inRange(playthrough.startedOn), inRange(playthrough.finishedOn)),
      ),
    )
    .all();
}

/** Every playthrough of the games given, to number those that show up in a range. */
export function listGamesPlaythroughs(db: Db, userId: string, gameIds: string[]) {
  if (gameIds.length === 0) return [];
  return db
    .select({ row: playthrough, gameId: libraryEntry.gameId })
    .from(playthrough)
    .innerJoin(libraryEntry, eq(libraryEntry.id, playthrough.entryId))
    .where(and(eq(libraryEntry.userId, userId), inArray(libraryEntry.gameId, gameIds)))
    .all();
}

export function listFeedNotes(db: Db, userId: string, range: FeedRange) {
  return db
    .select({ row: diaryEntry, ...gameColumns })
    .from(diaryEntry)
    .innerJoin(libraryEntry, eq(libraryEntry.id, diaryEntry.entryId))
    .innerJoin(game, eq(game.id, libraryEntry.gameId))
    .where(
      and(
        entryOfGame(userId, range.gameId),
        gte(diaryEntry.date, range.from),
        lte(diaryEntry.date, range.to),
      ),
    )
    .all();
}

export function listFeedActivity(db: Db, userId: string, range: FeedRange) {
  const rows = db
    .select({
      row: activity,
      gameId: game.id,
      name: game.name,
      coverImageId: game.coverImageId,
    })
    .from(activity)
    .leftJoin(libraryEntry, eq(libraryEntry.id, activity.entryId))
    .leftJoin(game, eq(game.id, libraryEntry.gameId))
    .where(
      and(
        eq(activity.userId, userId),
        gte(activity.date, range.from),
        lte(activity.date, range.to),
        range.gameId === undefined ? undefined : eq(game.id, range.gameId),
      ),
    )
    .all();
  return rows;
}

/** Imported games in the collection, each with the connection it came through. */
const collectionItems = (userId: string, gameId: string | undefined) =>
  and(
    eq(connection.userId, userId),
    eq(importItem.state, "matched"),
    eq(libraryEntry.userId, userId),
    gameId === undefined ? undefined : eq(importItem.gameId, gameId),
  );

/** Snapshots of the games in the collection that can tell of play inside the range. */
export function listFeedSnapshots(db: Db, userId: string, range: FeedRange) {
  // Each connection syncs on its own days. Play is measured from its last snapshot before the
  // range, and its first snapshot after the range can still hold play from inside it. Both are
  // one index lookup per connection.
  const connections = db
    .select({ id: connection.id })
    .from(connection)
    .where(eq(connection.userId, userId))
    .all();
  const spans = connections.map(({ id }) => {
    const before = db
      .select({ date: playtimeSnapshot.date })
      .from(playtimeSnapshot)
      .where(and(eq(playtimeSnapshot.connectionId, id), lt(playtimeSnapshot.date, range.from)))
      .orderBy(desc(playtimeSnapshot.date))
      .limit(1)
      .get()?.date;
    const after = db
      .select({ date: playtimeSnapshot.date })
      .from(playtimeSnapshot)
      .where(and(eq(playtimeSnapshot.connectionId, id), gt(playtimeSnapshot.date, range.to)))
      .orderBy(asc(playtimeSnapshot.date))
      .limit(1)
      .get()?.date;
    return and(
      eq(playtimeSnapshot.connectionId, id),
      gte(playtimeSnapshot.date, before ?? range.from),
      lte(playtimeSnapshot.date, after ?? range.to),
    );
  });
  if (spans.length === 0) return [];
  return db
    .select({
      connectionId: playtimeSnapshot.connectionId,
      externalId: playtimeSnapshot.externalId,
      date: playtimeSnapshot.date,
      minutes: playtimeSnapshot.minutes,
      takenAt: playtimeSnapshot.takenAt,
      lastPlayedAt: playtimeSnapshot.lastPlayedAt,
      // The game's latest start, for snapshots from before each kept its own.
      itemLastPlayedAt: importItem.lastPlayedAt,
      provider: connection.provider,
      ...gameColumns,
    })
    .from(playtimeSnapshot)
    .innerJoin(connection, eq(connection.id, playtimeSnapshot.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, playtimeSnapshot.connectionId),
        eq(importItem.externalId, playtimeSnapshot.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .innerJoin(game, eq(game.id, importItem.gameId))
    .where(and(collectionItems(userId, range.gameId), or(...spans)))
    .orderBy(asc(playtimeSnapshot.takenAt))
    .all();
}

/** Earned trophies and achievements with a date between two moments, with what names them. */
export function listFeedEarned(
  db: Db,
  userId: string,
  { from, to, gameId }: { from: Date; to: Date; gameId?: string | undefined },
) {
  return db
    .select({
      connectionId: achievementEarned.connectionId,
      provider: connection.provider,
      setId: achievementEarned.setId,
      setPlatform: achievementSummary.platform,
      setEarned: achievementSummary.earned,
      setTotal: achievementSummary.total,
      achievementId: achievementEarned.achievementId,
      earnedAt: achievementEarned.earnedAt,
      type: achievement.type,
      nameEn: achievement.nameEn,
      nameRu: achievement.nameRu,
      detailEn: achievement.detailEn,
      detailRu: achievement.detailRu,
      iconKey: achievement.iconKey,
      earnedRate: achievement.earnedRate,
      ...gameColumns,
    })
    .from(achievementEarned)
    .innerJoin(connection, eq(connection.id, achievementEarned.connectionId))
    .innerJoin(
      achievementSummary,
      and(
        eq(achievementSummary.connectionId, achievementEarned.connectionId),
        eq(achievementSummary.setId, achievementEarned.setId),
      ),
    )
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, achievementSummary.connectionId),
        eq(importItem.externalId, achievementSummary.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .innerJoin(game, eq(game.id, importItem.gameId))
    .innerJoin(
      achievement,
      and(
        eq(achievement.provider, connection.provider),
        eq(achievement.setId, achievementEarned.setId),
        eq(achievement.achievementId, achievementEarned.achievementId),
      ),
    )
    .where(
      and(
        collectionItems(userId, gameId),
        gte(achievementEarned.earnedAt, from),
        lte(achievementEarned.earnedAt, to),
      ),
    )
    .all();
}

/**
 * Sets earned whole whose last trophy came between two moments, with when the first one did.
 * The summary's counts are the service's own, so a set that later grows stops counting.
 */
export function listCompletedSets(
  db: Db,
  userId: string,
  { from, to, gameId }: { from: Date; to: Date; gameId?: string | undefined },
) {
  const first = sql<number>`min(${achievementEarned.earnedAt})`.mapWith(Number);
  const last = sql<number>`max(${achievementEarned.earnedAt})`;
  return db
    .select({
      connectionId: achievementEarned.connectionId,
      setId: achievementEarned.setId,
      platinum: achievementSummary.platinum,
      first,
    })
    .from(achievementEarned)
    .innerJoin(
      achievementSummary,
      and(
        eq(achievementSummary.connectionId, achievementEarned.connectionId),
        eq(achievementSummary.setId, achievementEarned.setId),
      ),
    )
    .innerJoin(connection, eq(connection.id, achievementEarned.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, achievementSummary.connectionId),
        eq(importItem.externalId, achievementSummary.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(
      and(
        collectionItems(userId, gameId),
        gt(achievementSummary.total, 0),
        eq(achievementSummary.earned, achievementSummary.total),
        isNotNull(achievementEarned.earnedAt),
      ),
    )
    .groupBy(achievementEarned.connectionId, achievementEarned.setId)
    .having(and(gte(last, from.getTime()), lte(last, to.getTime())))
    .all()
    .map((row) => ({ ...row, first: new Date(row.first) }));
}

/**
 * The day of the person's first playtime snapshot, or of one game's: hours by day are known
 * from then on.
 */
export function findFirstSnapshotDay(db: Db, userId: string, gameId?: string): string | null {
  const query = db
    .select({ day: sql<string | null>`min(${playtimeSnapshot.date})` })
    .from(playtimeSnapshot)
    .innerJoin(connection, eq(connection.id, playtimeSnapshot.connectionId));
  if (gameId === undefined) return query.where(eq(connection.userId, userId)).get()?.day ?? null;
  return (
    query
      .innerJoin(
        importItem,
        and(
          eq(importItem.connectionId, playtimeSnapshot.connectionId),
          eq(importItem.externalId, playtimeSnapshot.externalId),
        ),
      )
      .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
      .where(collectionItems(userId, gameId))
      .get()?.day ?? null
  );
}

/** The earliest day anything in the diary could fall on, so that paging knows where to stop. */
export function findFeedStart(
  db: Db,
  userId: string,
  gameId?: string,
): {
  day: string | null;
  earnedAt: Date | null;
} {
  const own = and(
    eq(libraryEntry.userId, userId),
    gameId === undefined ? undefined : eq(libraryEntry.gameId, gameId),
  );
  const earliest = (rows: (string | null | undefined)[]) =>
    rows.reduce<string | null>(
      (low, day) => (day && (low === null || day < low) ? day : low),
      null,
    );

  // Two columns, since SQLite's two-argument min() is empty as soon as either side is.
  const playthroughDays = db
    .select({
      started: sql<string | null>`min(${playthrough.startedOn})`,
      finished: sql<string | null>`min(${playthrough.finishedOn})`,
    })
    .from(playthrough)
    .innerJoin(libraryEntry, eq(libraryEntry.id, playthrough.entryId))
    .where(own)
    .get();
  const noted = db
    .select({ day: sql<string | null>`min(${diaryEntry.date})` })
    .from(diaryEntry)
    .innerJoin(libraryEntry, eq(libraryEntry.id, diaryEntry.entryId))
    .where(own)
    .get()?.day;
  const happened = db
    .select({ day: sql<string | null>`min(${activity.date})` })
    .from(activity)
    .leftJoin(libraryEntry, eq(libraryEntry.id, activity.entryId))
    .where(
      and(
        eq(activity.userId, userId),
        gameId === undefined ? undefined : eq(libraryEntry.gameId, gameId),
      ),
    )
    .get()?.day;
  const snapshot = db
    .select({ day: sql<string | null>`min(${playtimeSnapshot.date})` })
    .from(playtimeSnapshot)
    .innerJoin(connection, eq(connection.id, playtimeSnapshot.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, playtimeSnapshot.connectionId),
        eq(importItem.externalId, playtimeSnapshot.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(collectionItems(userId, gameId))
    .get()?.day;
  const earned = db
    .select({ at: sql<number | null>`min(${achievementEarned.earnedAt})` })
    .from(achievementEarned)
    .innerJoin(connection, eq(connection.id, achievementEarned.connectionId))
    .innerJoin(
      achievementSummary,
      and(
        eq(achievementSummary.connectionId, achievementEarned.connectionId),
        eq(achievementSummary.setId, achievementEarned.setId),
      ),
    )
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, achievementSummary.connectionId),
        eq(importItem.externalId, achievementSummary.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(collectionItems(userId, gameId))
    .get()?.at;
  return {
    day: earliest([playthroughDays?.started, playthroughDays?.finished, noted, happened, snapshot]),
    earnedAt: earned == null ? null : new Date(earned),
  };
}
