import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  achievement,
  achievementEarned,
  achievementSummary,
  connection,
  diaryEntry,
  game,
  importItem,
  libraryEntry,
  playthrough,
  playtimeChange,
  playtimeSnapshot,
} from "./schema.js";

// What the statistics count, read whole for one person and added up at reading time.

/** Imported games that count: matched to a game that is in the person's collection. */
const countedItems = (userId: string) =>
  and(
    eq(connection.userId, userId),
    eq(importItem.state, "matched"),
    eq(libraryEntry.userId, userId),
  );

/** Every game in the collection, with what the statistics show of it. */
export function listStatsGames(db: Db, userId: string) {
  return db
    .select({
      gameId: game.id,
      name: game.name,
      coverImageId: game.coverImageId,
      backgroundImageId: game.backgroundImageId,
      genres: game.genres,
      platforms: game.platforms,
      status: libraryEntry.status,
    })
    .from(libraryEntry)
    .innerJoin(game, eq(game.id, libraryEntry.gameId))
    .where(eq(libraryEntry.userId, userId))
    .all();
}

/** Minutes each service reports per game, with the consoles of the game's trophy sets. */
export function listImportedMinutes(db: Db, userId: string) {
  const minutes = db
    .select({
      gameId: sql<string>`${importItem.gameId}`,
      provider: connection.provider,
      minutes: sql<number>`sum(${importItem.minutes})`.mapWith(Number),
    })
    .from(importItem)
    .innerJoin(connection, eq(connection.id, importItem.connectionId))
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(countedItems(userId))
    .groupBy(importItem.gameId, connection.provider)
    .all();
  const sets = db
    .select({ gameId: sql<string>`${importItem.gameId}`, platform: achievementSummary.platform })
    .from(achievementSummary)
    .innerJoin(connection, eq(connection.id, achievementSummary.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, achievementSummary.connectionId),
        eq(importItem.externalId, achievementSummary.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(and(countedItems(userId), eq(connection.provider, "psn")))
    .all();
  const trophyPlatforms = new Map<string, string[]>();
  for (const { gameId, platform } of sets) {
    trophyPlatforms.set(gameId, [...(trophyPlatforms.get(gameId) ?? []), platform]);
  }
  return { minutes, trophyPlatforms };
}

/** The person's notes with time in them. */
export function listNotedMinutes(db: Db, userId: string) {
  return db
    .select({
      gameId: libraryEntry.gameId,
      date: diaryEntry.date,
      minutes: sql<number>`${diaryEntry.minutes}`,
      platform: diaryEntry.platform,
    })
    .from(diaryEntry)
    .innerJoin(libraryEntry, eq(libraryEntry.id, diaryEntry.entryId))
    .where(and(eq(libraryEntry.userId, userId), sql`${diaryEntry.minutes} > 0`))
    .all();
}

/** The play of the collection's imported games between neighbouring snapshots. */
export function listPlayChanges(db: Db, userId: string) {
  return db
    .select({
      gameId: sql<string>`${importItem.gameId}`,
      provider: connection.provider,
      takenAt: playtimeChange.takenAt,
      startedAt: playtimeChange.startedAt,
      minutes: playtimeChange.minutes,
    })
    .from(playtimeChange)
    .innerJoin(connection, eq(connection.id, playtimeChange.connectionId))
    .innerJoin(
      importItem,
      and(
        eq(importItem.connectionId, playtimeChange.connectionId),
        eq(importItem.externalId, playtimeChange.externalId),
      ),
    )
    .innerJoin(libraryEntry, eq(libraryEntry.gameId, importItem.gameId))
    .where(countedItems(userId))
    .all();
}

/** Where hours by day come from: the services with snapshots, and the day the first one tells of. */
export function findHoursSince(db: Db, userId: string) {
  const rows = db
    .select({
      provider: connection.provider,
      day: sql<string>`min(${playtimeSnapshot.date})`,
    })
    .from(playtimeSnapshot)
    .innerJoin(connection, eq(connection.id, playtimeSnapshot.connectionId))
    .where(eq(connection.userId, userId))
    .groupBy(connection.provider)
    .all();
  return {
    day: rows.reduce<string | null>(
      (low, { day }) => (low === null || day < low ? day : low),
      null,
    ),
    providers: rows.map(({ provider }) => provider).sort(),
  };
}

/** Playthroughs that ended, completed or given up on, with the game. */
export function listFinishedPlaythroughs(db: Db, userId: string) {
  return db
    .select({
      gameId: game.id,
      name: game.name,
      coverImageId: game.coverImageId,
      finishedOn: sql<string>`${playthrough.finishedOn}`,
      result: playthrough.result,
    })
    .from(playthrough)
    .innerJoin(libraryEntry, eq(libraryEntry.id, playthrough.entryId))
    .innerJoin(game, eq(game.id, libraryEntry.gameId))
    .where(
      and(
        eq(libraryEntry.userId, userId),
        isNotNull(playthrough.finishedOn),
        inArray(playthrough.result, ["completed", "dropped"]),
      ),
    )
    .all();
}

/**
 * When each trophy and achievement of the collection's games was earned, and which are platinum,
 * with the set it belongs to and how far along that set is.
 */
export function listEarnedMoments(db: Db, userId: string) {
  return db
    .select({
      gameId: sql<string>`${importItem.gameId}`,
      provider: connection.provider,
      connectionId: achievementEarned.connectionId,
      setId: achievementEarned.setId,
      setEarned: achievementSummary.earned,
      setTotal: achievementSummary.total,
      setPlatinum: achievementSummary.platinum,
      earnedAt: sql<number>`${achievementEarned.earnedAt}`.mapWith(
        (value: number) => new Date(value),
      ),
      platinum: sql<number>`${achievement.type} = 'platinum'`.mapWith(Boolean),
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
    .leftJoin(
      achievement,
      and(
        eq(achievement.provider, connection.provider),
        eq(achievement.setId, achievementEarned.setId),
        eq(achievement.achievementId, achievementEarned.achievementId),
      ),
    )
    .where(and(countedItems(userId), isNotNull(achievementEarned.earnedAt)))
    .all();
}
