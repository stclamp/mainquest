import { randomUUIDv7 } from "node:crypto";
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  min,
  ne,
  notInArray,
  or,
  sql,
  sum,
} from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  achievementSummary,
  connection,
  game,
  importItem,
  instanceSetting,
  libraryEntry,
  playtimeChange,
  playtimeSnapshot,
} from "./schema.js";
import { getSetting } from "./settings.js";

export type ConnectionRow = typeof connection.$inferSelect;
export type ConnectionStatus = ConnectionRow["status"];
export type ConnectionProvider = ConnectionRow["provider"];
export type ImportItemRow = typeof importItem.$inferSelect;
export type ImportState = ImportItemRow["state"];
export type MatchedBy = NonNullable<ImportItemRow["matchedBy"]>;

type ConnectionChange = Partial<
  Pick<
    ConnectionRow,
    | "externalId"
    | "profileInput"
    | "displayName"
    | "avatarUrl"
    | "status"
    | "statusDetail"
    | "syncedAt"
    | "runId"
    | "runTotal"
    | "runDone"
    | "runStartedAt"
    | "credentials"
    | "signedInAt"
  >
>;

const own = (userId: string, id: string) =>
  and(eq(connection.userId, userId), eq(connection.id, id));

/** The connection to `provider` that is in use, if any. */
export function findLiveConnection(db: Db, userId: string, provider: ConnectionProvider) {
  return db
    .select()
    .from(connection)
    .where(
      and(
        eq(connection.userId, userId),
        eq(connection.provider, provider),
        ne(connection.status, "disconnected"),
      ),
    )
    .get();
}

export function findConnection(db: Db, userId: string, id: string) {
  return db.select().from(connection).where(own(userId, id)).get();
}

/** The row of an account connected before, disconnected since or not. */
export function findConnectionByAccount(
  db: Db,
  userId: string,
  provider: ConnectionProvider,
  externalId: string,
) {
  return db
    .select()
    .from(connection)
    .where(
      and(
        eq(connection.userId, userId),
        eq(connection.provider, provider),
        eq(connection.externalId, externalId),
      ),
    )
    .get();
}

export interface NewConnection {
  provider: ConnectionProvider;
  externalId: string | null;
  profileInput: string;
}

export function insertConnection(db: Db, userId: string, values: NewConnection, now: Date) {
  return db
    .insert(connection)
    .values({ ...values, id: randomUUIDv7(), userId, status: "pending", createdAt: now })
    .returning()
    .get();
}

/** Undefined when the person has no such connection. */
export function updateConnection(
  db: Db,
  userId: string,
  id: string,
  change: ConnectionChange,
): ConnectionRow | undefined {
  return db.update(connection).set(change).where(own(userId, id)).returning().get();
}

/** Whether `runId` is still the connection's run and the person hasn't disconnected. */
export function isRunLive(
  db: Pick<Db, "select">,
  userId: string,
  id: string,
  runId: string,
): boolean {
  const row = db
    .select({ id: connection.id })
    .from(connection)
    .where(and(own(userId, id), eq(connection.runId, runId), ne(connection.status, "disconnected")))
    .get();
  return row !== undefined;
}

/**
 * Writes on behalf of a running sync, and only while it is still that sync's run and the person
 * hasn't disconnected meanwhile: a late answer from Steam must not bring a connection back.
 */
export function updateRun(
  db: Db,
  userId: string,
  id: string,
  runId: string,
  change: ConnectionChange,
): ConnectionRow | undefined {
  return db
    .update(connection)
    .set(change)
    .where(and(own(userId, id), eq(connection.runId, runId), ne(connection.status, "disconnected")))
    .returning()
    .get();
}

/**
 * Puts a renewed sign-in in place of the one it was renewed from. Refused when that one is no
 * longer in use: the person disconnected or signed in again while the service answered.
 */
export function replaceCredentials(
  db: Db,
  userId: string,
  id: string,
  replaced: string,
  credentials: string,
): boolean {
  const { changes } = db
    .update(connection)
    .set({ credentials })
    .where(and(own(userId, id), eq(connection.credentials, replaced)))
    .run();
  return changes > 0;
}

/**
 * Forgets a sign-in the service turned down and ends the run that used it, unless the person has
 * disconnected or signed in again meanwhile.
 */
export function signOutConnection(
  db: Db,
  userId: string,
  id: string,
  refused: string | null,
  detail: string | null,
): void {
  db.update(connection)
    .set({ status: "signed_out", statusDetail: detail, credentials: null, runId: null })
    .where(
      and(
        own(userId, id),
        refused === null ? isNull(connection.credentials) : eq(connection.credentials, refused),
        ne(connection.status, "disconnected"),
      ),
    )
    .run();
}

/** Every stored sign-in, across all people, so that text bound for logs can be cleaned of them. */
export function listCredentials(db: Db): { id: string; credentials: string }[] {
  return db
    .select({ id: connection.id, credentials: connection.credentials })
    .from(connection)
    .where(isNotNull(connection.credentials))
    .all()
    .flatMap(({ id, credentials }) => (credentials === null ? [] : [{ id, credentials }]));
}

export function deleteConnection(db: Db, userId: string, id: string): void {
  db.delete(connection).where(own(userId, id)).run();
}

/**
 * Counts one finished portion of matching, and answers with how far the run has got. A portion
 * of an earlier run changes nothing and gets undefined.
 */
export function countMatchedPortion(
  db: Db,
  userId: string,
  id: string,
  runId: string,
): { runDone: number; runTotal: number } | undefined {
  return db
    .update(connection)
    .set({ runDone: sql`${connection.runDone} + 1` })
    .where(and(own(userId, id), eq(connection.runId, runId), ne(connection.status, "disconnected")))
    .returning({ runDone: connection.runDone, runTotal: connection.runTotal })
    .get();
}

/** Every connection the nightly sync visits, across all people: it is the server's own work. */
export function listConnectionsToSync(db: Db, skip: ConnectionStatus[]) {
  return db
    .select({
      id: connection.id,
      userId: connection.userId,
      provider: connection.provider,
      status: connection.status,
      syncedAt: connection.syncedAt,
    })
    .from(connection)
    .where(notInArray(connection.status, skip))
    .all();
}

export interface OwnedGame {
  externalId: string;
  name: string;
  minutes: number;
  lastPlayedAt: Date | null;
  /** False for a game the service keeps no hours for: there is no history of it to write. */
  hasPlaytime?: boolean;
  /** The store ID the catalog knows the game by, where it isn't `externalId`. */
  storeId?: string | null;
}

/** What the connection has already brought, by the service's own ID. */
export function listImportItems(db: Db, userId: string, connectionId: string) {
  const rows = db
    .select({
      id: importItem.id,
      externalId: importItem.externalId,
      name: importItem.name,
      minutes: importItem.minutes,
      lastPlayedAt: importItem.lastPlayedAt,
      state: importItem.state,
      storeId: importItem.storeId,
    })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(and(eq(connection.userId, userId), eq(importItem.connectionId, connectionId)))
    .all();
  return new Map(rows.map((row) => [row.externalId, row]));
}

/**
 * Notes what the service lists but is no game, so that it isn't asked about again. Nothing is
 * written once the run is no longer the connection's own.
 */
export function addSkippedItems(
  db: Db,
  userId: string,
  connectionId: string,
  runId: string,
  items: { externalId: string; name: string }[],
): void {
  db.transaction((tx) => {
    if (!isRunLive(tx, userId, connectionId, runId)) return;
    for (const item of items) {
      tx.insert(importItem)
        .values({ ...item, id: randomUUIDv7(), connectionId, minutes: 0, state: "skipped" })
        .onConflictDoNothing()
        .run();
    }
  });
}

/** Keeps the store ID found for an item, so that a repeated match doesn't ask for it again. */
export function setItemStoreId(db: Db, userId: string, itemId: string, storeId: string): void {
  db.update(importItem)
    .set({ storeId })
    .where(and(ownItems(userId), eq(importItem.id, itemId)))
    .run();
}

/**
 * Brings the imported games up to date and answers with the IDs of those still waiting to be
 * matched. What the person decided about a game — hidden, removed, matched — stays as it is.
 */
export function saveOwnedGames(
  db: Db,
  userId: string,
  connectionId: string,
  runId: string,
  games: OwnedGame[],
  date: string,
  takenAt: Date,
  /** Whether a game got its hours after the sync at the given moment. */
  startedSince: (game: OwnedGame, previousAt: Date) => boolean,
  /** The play between a game's snapshots, kept for reading its hours by day. */
  changesOf: ChangesOf,
  /**
   * The sync before this one, for a service that leaves games without hours out of the history: a
   * collection never played has no snapshot to tell of that sync.
   */
  syncBefore?: { date: string; takenAt: Date },
): string[] {
  return db.transaction((tx) => {
    // A late answer for a run that was replaced or disconnected meanwhile writes nothing.
    const live = tx
      .select({ id: connection.id })
      .from(connection)
      .where(
        and(
          own(userId, connectionId),
          eq(connection.runId, runId),
          ne(connection.status, "disconnected"),
        ),
      )
      .get();
    if (!live) return [];

    // The sync before this one, if there was one.
    const previous =
      tx
        .select({ date: playtimeSnapshot.date, takenAt: playtimeSnapshot.takenAt })
        .from(playtimeSnapshot)
        .where(
          and(
            eq(playtimeSnapshot.connectionId, connectionId),
            lt(playtimeSnapshot.takenAt, takenAt),
          ),
        )
        .orderBy(desc(playtimeSnapshot.takenAt))
        .limit(1)
        .get() ?? syncBefore;

    for (const { hasPlaytime = true, ...owned } of games) {
      tx.insert(importItem)
        .values({ ...owned, id: randomUUIDv7(), connectionId, state: "pending" })
        .onConflictDoUpdate({
          target: [importItem.connectionId, importItem.externalId],
          set: {
            name: owned.name,
            minutes: owned.minutes,
            lastPlayedAt: owned.lastPlayedAt,
            storeId: owned.storeId ?? null,
          },
        })
        .run();
      if (!hasPlaytime) continue;
      const before = tx
        .select({ minutes: playtimeSnapshot.minutes })
        .from(playtimeSnapshot)
        .where(
          and(
            eq(playtimeSnapshot.connectionId, connectionId),
            eq(playtimeSnapshot.externalId, owned.externalId),
            lt(playtimeSnapshot.takenAt, takenAt),
          ),
        )
        .orderBy(desc(playtimeSnapshot.takenAt))
        .limit(1)
        .get();
      if (
        previous &&
        startedSince(owned, previous.takenAt) &&
        isFirstSeen(tx, connectionId, owned.externalId, takenAt)
      ) {
        // Hours are the difference between two snapshots, and a game first seen with hours
        // already on it has nothing to take them from. One that was started since the last sync
        // was not in the library then, or was there with none: it had zero hours at that sync.
        tx.insert(playtimeSnapshot)
          .values({
            connectionId,
            externalId: owned.externalId,
            date: previous.date,
            minutes: 0,
            takenAt: previous.takenAt,
            lastPlayedAt: null,
          })
          .onConflictDoNothing()
          .run();
      }
      const snapshot = { minutes: owned.minutes, takenAt, lastPlayedAt: owned.lastPlayedAt };
      tx.insert(playtimeSnapshot)
        .values({ connectionId, externalId: owned.externalId, date, ...snapshot })
        .onConflictDoUpdate({
          // The same sync run again, never another sync: those each keep a row of their own.
          target: [
            playtimeSnapshot.connectionId,
            playtimeSnapshot.externalId,
            playtimeSnapshot.takenAt,
          ],
          set: snapshot,
        })
        .run();
      // Only a game played since the last sync has new play to keep.
      if (before?.minutes !== owned.minutes) {
        replaceTrackChanges(tx, connectionId, owned.externalId, owned.lastPlayedAt, changesOf);
      }
    }

    return tx
      .select({ id: importItem.id })
      .from(importItem)
      .where(and(eq(importItem.connectionId, connectionId), eq(importItem.state, "pending")))
      .orderBy(importItem.id)
      .all()
      .map(({ id }) => id);
  });
}

export interface StoredSnapshot {
  date: string;
  minutes: number;
  takenAt: Date;
  lastPlayedAt: Date | null;
}

export interface StoredChange {
  takenAt: Date;
  minutes: number;
  startedAt: Date | null;
}

/** The rule that turns a game's snapshots into its play, with the game's latest start. */
export type ChangesOf = (
  snapshots: StoredSnapshot[],
  itemLastPlayedAt: Date | null,
) => StoredChange[];

/** Works out one game's play again from all its snapshots. */
function replaceTrackChanges(
  tx: Pick<Db, "select" | "delete" | "insert">,
  connectionId: string,
  externalId: string,
  itemLastPlayedAt: Date | null,
  changesOf: ChangesOf,
): void {
  const track = and(
    eq(playtimeSnapshot.connectionId, connectionId),
    eq(playtimeSnapshot.externalId, externalId),
  );
  const snapshots = tx
    .select({
      date: playtimeSnapshot.date,
      minutes: playtimeSnapshot.minutes,
      takenAt: playtimeSnapshot.takenAt,
      lastPlayedAt: playtimeSnapshot.lastPlayedAt,
    })
    .from(playtimeSnapshot)
    .where(track)
    .all();
  tx.delete(playtimeChange)
    .where(
      and(eq(playtimeChange.connectionId, connectionId), eq(playtimeChange.externalId, externalId)),
    )
    .run();
  const changes = changesOf(snapshots, itemLastPlayedAt);
  if (changes.length > 0) {
    tx.insert(playtimeChange)
      .values(changes.map((change) => ({ connectionId, externalId, ...change })))
      .run();
  }
}

const CHANGES_PENDING = "playtime_changes_pending";

/**
 * Works out the play of every game from its snapshots, once, after the table for it was added:
 * the snapshots kept before then have none yet. Read one game at a time, so that years of
 * snapshots never sit in memory at once.
 */
export function buildPendingChanges(db: Db, changesOf: ChangesOf): void {
  if (getSetting(db, CHANGES_PENDING) === undefined) return;
  db.transaction((tx) => {
    tx.delete(playtimeChange).run();
    const tracks = tx
      .select({
        connectionId: playtimeSnapshot.connectionId,
        externalId: playtimeSnapshot.externalId,
        itemLastPlayedAt: sql<number | null>`max(${importItem.lastPlayedAt})`,
      })
      .from(playtimeSnapshot)
      .leftJoin(
        importItem,
        and(
          eq(importItem.connectionId, playtimeSnapshot.connectionId),
          eq(importItem.externalId, playtimeSnapshot.externalId),
        ),
      )
      .groupBy(playtimeSnapshot.connectionId, playtimeSnapshot.externalId)
      .all();
    for (const { connectionId, externalId, itemLastPlayedAt } of tracks) {
      replaceTrackChanges(
        tx,
        connectionId,
        externalId,
        itemLastPlayedAt === null ? null : new Date(itemLastPlayedAt),
        changesOf,
      );
    }
    tx.delete(instanceSetting).where(eq(instanceSetting.key, CHANGES_PENDING)).run();
  });
}

/** Whether no sync before the one at `takenAt` has a snapshot of the game. */
function isFirstSeen(
  tx: Pick<Db, "select">,
  connectionId: string,
  externalId: string,
  takenAt: Date,
): boolean {
  const earlier = tx
    .select({ takenAt: playtimeSnapshot.takenAt })
    .from(playtimeSnapshot)
    .where(
      and(
        eq(playtimeSnapshot.connectionId, connectionId),
        eq(playtimeSnapshot.externalId, externalId),
        lt(playtimeSnapshot.takenAt, takenAt),
      ),
    )
    .limit(1)
    .get();
  return earlier === undefined;
}

/** The given items that are still waiting, so that a repeated portion skips what it already did. */
export function listPendingItems(db: Db, userId: string, connectionId: string, ids: string[]) {
  return db
    .select({
      id: importItem.id,
      externalId: importItem.externalId,
      name: importItem.name,
      storeId: importItem.storeId,
    })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(
      and(
        eq(connection.userId, userId),
        eq(importItem.connectionId, connectionId),
        inArray(importItem.id, ids),
        eq(importItem.state, "pending"),
      ),
    )
    .all();
}

const ownItems = (userId: string | AnyColumn) =>
  inArray(
    importItem.connectionId,
    sql`(select ${connection.id} from ${connection} where ${connection.userId} = ${userId})`,
  );

/** The items whose hours count for a game: one rule for the hours shown and for the order. */
const countedItems = (userId: string | AnyColumn) =>
  and(ownItems(userId), eq(importItem.state, "matched"));

/**
 * A game's hours inside a query of the collection, for ordering by them. Never played gives
 * null, the same as not imported.
 */
export const playedMinutes = (userId: AnyColumn, gameId: AnyColumn) =>
  sql<number | null>`(select nullif(sum(${importItem.minutes}), 0) from ${importItem}
    where ${countedItems(userId)} and ${importItem.gameId} = ${gameId})`;

export function setItemMatched(
  db: Db,
  userId: string,
  itemId: string,
  gameId: string,
  matchedBy: MatchedBy,
): void {
  db.update(importItem)
    .set({ state: "matched", gameId, matchedBy })
    .where(and(ownItems(userId), eq(importItem.id, itemId), eq(importItem.state, "pending")))
    .run();
}

export function setItemsUnmatched(db: Db, userId: string, itemIds: string[]): void {
  if (itemIds.length === 0) return;
  db.update(importItem)
    .set({ state: "unmatched" })
    .where(and(ownItems(userId), inArray(importItem.id, itemIds), eq(importItem.state, "pending")))
    .run();
}

/** Games taken out of the collection by hand stay out on the next sync. */
export function markImportsRemoved(db: Db, userId: string, gameId: string): void {
  db.update(importItem)
    .set({ state: "removed" })
    .where(and(ownItems(userId), eq(importItem.gameId, gameId), eq(importItem.state, "matched")))
    .run();
}

/** Adding a removed game again by hand makes it count as imported once more. */
export function markImportsRestored(db: Db, userId: string, gameId: string): void {
  db.update(importItem)
    .set({ state: "matched" })
    .where(and(ownItems(userId), eq(importItem.gameId, gameId), eq(importItem.state, "removed")))
    .run();
}

/** Total minutes per imported game over all the person's connections, at 0 too. */
export function sumMinutes(db: Db, userId: string, gameIds: string[]): Map<string, number> {
  if (gameIds.length === 0) return new Map();
  const rows = db
    .select({ gameId: importItem.gameId, minutes: sum(importItem.minutes).mapWith(Number) })
    .from(importItem)
    .where(and(countedItems(userId), inArray(importItem.gameId, gameIds)))
    .groupBy(importItem.gameId)
    .all();
  return new Map(
    rows.flatMap(({ gameId, minutes }) => (gameId === null ? [] : [[gameId, minutes]])),
  );
}

/** Services as every screen lists them. */
const SOURCE_ORDER: readonly ConnectionProvider[] = connection.provider.enumValues;

/**
 * The services each imported game came from, never played too. An account no longer connected
 * counts as well, the same as its hours do.
 */
export function listServices(
  db: Db,
  userId: string,
  gameIds: string[],
): Map<string, ConnectionProvider[]> {
  if (gameIds.length === 0) return new Map();
  const rows = db
    .selectDistinct({ gameId: importItem.gameId, provider: connection.provider })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(and(countedItems(userId), inArray(importItem.gameId, gameIds)))
    .all();
  const services = new Map<string, ConnectionProvider[]>();
  for (const service of SOURCE_ORDER) {
    for (const { gameId, provider } of rows) {
      if (gameId === null || provider !== service) continue;
      services.set(gameId, [...(services.get(gameId) ?? []), provider]);
    }
  }
  return services;
}

/** Hours of one game and the day its history starts, or undefined if it wasn't imported. */
export function findGamePlaytime(db: Db, userId: string, gameId: string) {
  const items = db
    .select({
      connectionId: importItem.connectionId,
      externalId: importItem.externalId,
      minutes: importItem.minutes,
    })
    .from(importItem)
    .where(and(ownItems(userId), eq(importItem.gameId, gameId), eq(importItem.state, "matched")))
    .all();
  if (items.length === 0) return undefined;

  const providers = new Map(
    db
      .select({ id: connection.id, provider: connection.provider })
      .from(connection)
      .where(
        and(
          eq(connection.userId, userId),
          inArray(connection.id, [...new Set(items.map((item) => item.connectionId))]),
        ),
      )
      .all()
      .map(({ id, provider }) => [id, provider]),
  );
  const bySource = new Map<ConnectionProvider, number>();
  for (const item of items) {
    const provider = providers.get(item.connectionId);
    if (provider !== undefined)
      bySource.set(provider, (bySource.get(provider) ?? 0) + item.minutes);
  }

  let since: string | null = null;
  for (const item of items) {
    const first = db
      .select({ date: min(playtimeSnapshot.date) })
      .from(playtimeSnapshot)
      .where(
        and(
          eq(playtimeSnapshot.connectionId, item.connectionId),
          eq(playtimeSnapshot.externalId, item.externalId),
        ),
      )
      .get()?.date;
    if (first != null && (since === null || first < since)) since = first;
  }
  return {
    minutes: items.reduce((total, item) => total + item.minutes, 0),
    since,
    bySource: [...bySource]
      .map(([provider, minutes]) => ({ provider, minutes }))
      .sort((a, b) => SOURCE_ORDER.indexOf(a.provider) - SOURCE_ORDER.indexOf(b.provider)),
  };
}

export function countItemsByState(db: Db, userId: string, connectionId: string) {
  const rows = db
    .select({ state: importItem.state, total: sql<number>`count(*)` })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(and(eq(connection.userId, userId), eq(importItem.connectionId, connectionId)))
    .groupBy(importItem.state)
    .all();
  return Object.fromEntries(rows.map(({ state, total }) => [state, total])) as Partial<
    Record<ImportState, number>
  >;
}

/**
 * Games, not store entries: several editions of one game in Steam land on a single game in the
 * library, and the card should agree with what the person sees there.
 */
export function countMatchedGames(db: Db, userId: string, connectionId: string): number {
  return (
    db
      .select({ total: sql<number>`count(distinct ${importItem.gameId})` })
      .from(importItem)
      .innerJoin(connection, eq(connection.id, importItem.connectionId))
      .where(
        and(
          eq(connection.userId, userId),
          eq(importItem.connectionId, connectionId),
          eq(importItem.state, "matched"),
        ),
      )
      .get()?.total ?? 0
  );
}

export function findFirstSnapshotDate(db: Db, userId: string, connectionId: string) {
  return (
    db
      .select({ date: min(playtimeSnapshot.date) })
      .from(playtimeSnapshot)
      .innerJoin(connection, eq(connection.id, playtimeSnapshot.connectionId))
      .where(and(eq(connection.userId, userId), eq(playtimeSnapshot.connectionId, connectionId)))
      .get()?.date ?? null
  );
}

/** Games started since `after`, with what decides whether they belong in the hint. */
export function listRecentlyStarted(db: Db, userId: string, after: Date) {
  return db
    .select({
      gameId: game.id,
      name: game.name,
      coverImageId: game.coverImageId,
      minutes: importItem.minutes,
      status: libraryEntry.status,
      lastPlayedAt: importItem.lastPlayedAt,
      hintDismissedAt: importItem.hintDismissedAt,
    })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .innerJoin(game, eq(game.id, importItem.gameId))
    .innerJoin(
      libraryEntry,
      and(eq(libraryEntry.gameId, importItem.gameId), eq(libraryEntry.userId, userId)),
    )
    .where(
      and(
        eq(connection.userId, userId),
        eq(importItem.state, "matched"),
        isNotNull(importItem.lastPlayedAt),
        gte(importItem.lastPlayedAt, after),
      ),
    )
    .orderBy(sql`${importItem.lastPlayedAt} desc`)
    .all();
}

export function dismissRecentHints(db: Db, userId: string, gameIds: string[], now: Date): void {
  if (gameIds.length === 0) return;
  db.update(importItem)
    .set({ hintDismissedAt: now })
    .where(and(ownItems(userId), inArray(importItem.gameId, gameIds)))
    .run();
}

/** Where a page of import items stopped: the sort key of the last name, then its ID. */
export interface ItemPosition {
  key: string;
  id: string;
}

const itemKey = sql<string>`title_sort_key(${importItem.name})`;

/**
 * A connection's items in one state, by name. Paged by position: rows leave the list while
 * someone works through it, and an offset would then skip the ones after them.
 */
export function listItemsInState(
  db: Db,
  userId: string,
  connectionId: string,
  state: ImportState,
  after: ItemPosition | undefined,
  limit: number,
) {
  return db
    .select({
      id: importItem.id,
      name: importItem.name,
      minutes: importItem.minutes,
      sortKey: itemKey,
    })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(
      and(
        eq(connection.userId, userId),
        eq(importItem.connectionId, connectionId),
        eq(importItem.state, state),
        after === undefined
          ? undefined
          : or(
              sql`${itemKey} > ${after.key}`,
              and(sql`${itemKey} = ${after.key}`, sql`${importItem.id} > ${after.id}`),
            ),
      ),
    )
    .orderBy(itemKey, importItem.id)
    .limit(limit)
    .all();
}

/** Moves one of the person's items from one state to another; false if it wasn't in `from`. */
export function moveItem(
  db: Db,
  userId: string,
  itemId: string,
  from: ImportState,
  to: ImportState,
): boolean {
  return (
    db
      .update(importItem)
      .set({ state: to })
      .where(and(ownItems(userId), eq(importItem.id, itemId), eq(importItem.state, from)))
      .run().changes > 0
  );
}

/** Links an item nothing was found for to the game the person chose; false if it wasn't one. */
export function bindItem(db: Db, userId: string, itemId: string, gameId: string): boolean {
  return (
    db
      .update(importItem)
      .set({ state: "matched", gameId, matchedBy: "user" })
      .where(and(ownItems(userId), eq(importItem.id, itemId), eq(importItem.state, "unmatched")))
      .run().changes > 0
  );
}

/** Whether the person has an item waiting to be linked under this ID. */
export function isItemUnmatched(db: Db, userId: string, itemId: string): boolean {
  const row = db
    .select({ id: importItem.id })
    .from(importItem)
    .where(and(ownItems(userId), eq(importItem.id, itemId), eq(importItem.state, "unmatched")))
    .get();
  return row !== undefined;
}

/** `markImportsRemoved` for many games at once. */
export function markManyImportsRemoved(db: Db, userId: string, gameIds: string[]): void {
  if (gameIds.length === 0) return;
  db.update(importItem)
    .set({ state: "removed" })
    .where(
      and(ownItems(userId), inArray(importItem.gameId, gameIds), eq(importItem.state, "matched")),
    )
    .run();
}

export type TrophySummary = Omit<typeof achievementSummary.$inferInsert, "connectionId">;

/**
 * Replaces what the connection knows about its trophies with what the service said just now,
 * and only while the run is still the connection's own.
 */
export function saveTrophySummaries(
  db: Db,
  userId: string,
  connectionId: string,
  runId: string,
  summaries: TrophySummary[],
): void {
  db.transaction((tx) => {
    const live = tx
      .select({ id: connection.id })
      .from(connection)
      .where(
        and(
          own(userId, connectionId),
          eq(connection.runId, runId),
          ne(connection.status, "disconnected"),
        ),
      )
      .get();
    if (!live) return;
    tx.delete(achievementSummary).where(eq(achievementSummary.connectionId, connectionId)).run();
    for (const summary of summaries) {
      tx.insert(achievementSummary)
        .values({ ...summary, connectionId })
        .onConflictDoNothing()
        .run();
    }
  });
}

export interface SummaryCounts {
  earned: number;
  total: number;
  progress: number;
}

/** What the connection's summaries say now, by set, for a sync that only learns some of it. */
export function listSummaryCounts(
  db: Db,
  userId: string,
  connectionId: string,
): Map<string, SummaryCounts> {
  const rows = db
    .select({
      setId: achievementSummary.setId,
      earned: achievementSummary.earned,
      total: achievementSummary.total,
      progress: achievementSummary.progress,
    })
    .from(achievementSummary)
    .innerJoin(connection, eq(connection.id, achievementSummary.connectionId))
    .where(and(eq(connection.userId, userId), eq(achievementSummary.connectionId, connectionId)))
    .all();
  return new Map(rows.map(({ setId, ...counts }) => [setId, counts]));
}

/** The connection's summaries as stored, by set, for a service that doesn't always tell them all. */
export function listTrophySummaries(
  db: Db,
  userId: string,
  connectionId: string,
): Map<string, TrophySummary> {
  const rows = db
    .select({ summary: achievementSummary })
    .from(achievementSummary)
    .innerJoin(connection, eq(connection.id, achievementSummary.connectionId))
    .where(and(eq(connection.userId, userId), eq(achievementSummary.connectionId, connectionId)))
    .all();
  return new Map(rows.map(({ summary }) => [summary.setId, summary]));
}

/**
 * Writes the counts a loaded list gave: for Xbox and Epic Games only the list itself tells how
 * many achievements a game has.
 */
export function saveSummaryCounts(
  db: Db,
  userId: string,
  connectionId: string,
  setId: string,
  counts: SummaryCounts,
): void {
  const owned = db
    .select({ id: connection.id })
    .from(connection)
    .where(own(userId, connectionId))
    .get();
  if (!owned) return;
  db.update(achievementSummary)
    .set(counts)
    .where(
      and(eq(achievementSummary.connectionId, connectionId), eq(achievementSummary.setId, setId)),
    )
    .run();
}

/** Which import item each known set of trophies belongs to, by set. */
export function listTrophySetOwners(db: Db, userId: string, connectionId: string) {
  const rows = db
    .select({ setId: achievementSummary.setId, externalId: achievementSummary.externalId })
    .from(achievementSummary)
    .innerJoin(connection, eq(connection.id, achievementSummary.connectionId))
    .where(and(eq(connection.userId, userId), eq(achievementSummary.connectionId, connectionId)))
    .all();
  return new Map(rows.map(({ setId, externalId }) => [setId, externalId]));
}

/** Items whose trophy sets were already asked about, so that they aren't asked about again. */
export function listAchievementsChecked(db: Db, userId: string, connectionId: string) {
  const rows = db
    .select({ externalId: importItem.externalId })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .where(
      and(
        eq(connection.userId, userId),
        eq(importItem.connectionId, connectionId),
        isNotNull(importItem.achievementsCheckedAt),
      ),
    )
    .all();
  return new Set(rows.map(({ externalId }) => externalId));
}

export function markAchievementsChecked(
  db: Db,
  userId: string,
  connectionId: string,
  externalIds: string[],
  now: Date,
): void {
  if (externalIds.length === 0) return;
  db.update(importItem)
    .set({ achievementsCheckedAt: now })
    .where(
      and(
        ownItems(userId),
        eq(importItem.connectionId, connectionId),
        inArray(importItem.externalId, externalIds),
      ),
    )
    .run();
}

/**
 * The trophy and achievement sets of one game in the person's collection, from every connection
 * it came from: PlayStation's first, as the page lists them.
 */
export function findGameTrophies(db: Db, userId: string, gameId: string) {
  return db
    .select({
      provider: connection.provider,
      setId: achievementSummary.setId,
      name: achievementSummary.name,
      platform: achievementSummary.platform,
      earned: achievementSummary.earned,
      total: achievementSummary.total,
      progress: achievementSummary.progress,
      platinum: achievementSummary.platinum,
    })
    .from(achievementSummary)
    .innerJoin(connection, eq(connection.id, achievementSummary.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, achievementSummary.connectionId),
        eq(importItem.externalId, achievementSummary.externalId),
      ),
    )
    .where(
      and(
        ownItems(userId),
        eq(importItem.gameId, gameId),
        eq(importItem.state, "matched"),
        // The total of an Xbox or Epic game is only known once its list has loaded.
        gt(achievementSummary.total, 0),
      ),
    )
    .orderBy(
      sql`${connection.provider} = 'steam'`,
      achievementSummary.name,
      achievementSummary.platform,
    )
    .all();
}
