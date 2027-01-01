import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  achievement,
  achievementEarned,
  achievementGroup,
  achievementList,
  achievementSet,
  achievementSummary,
  connection,
  importItem,
  providerUsage,
} from "./schema.js";

export type AchievementProvider = (typeof achievementSet.$inferSelect)["provider"];
export type AchievementListState = (typeof achievementList.$inferSelect)["state"];

/** Requests the provider made on the given day of the server's calendar. */
export function countUsage(db: Db, provider: AchievementProvider, date: string): number {
  return (
    db
      .select({ requests: providerUsage.requests })
      .from(providerUsage)
      .where(and(eq(providerUsage.provider, provider), eq(providerUsage.date, date)))
      .get()?.requests ?? 0
  );
}

export function addUsage(db: Db, provider: AchievementProvider, date: string): void {
  db.insert(providerUsage)
    .values({ provider, date, requests: 1 })
    .onConflictDoUpdate({
      target: [providerUsage.provider, providerUsage.date],
      set: { requests: sql`${providerUsage.requests} + 1` },
    })
    .run();
}

export interface SetToLoad {
  setId: string;
  service: string;
  version: string;
  hasGroups: boolean;
  sourceUpdatedAt: string | null;
  state: AchievementListState | null;
  loaded: boolean;
  loadedUpdatedAt: string | null;
  /** When the person last played the game, as the service said. */
  lastPlayedAt: Date | null;
}

/** Sets of games in the person's collection, with where loading their list stands. */
function setsOfConnection(db: Db, userId: string, connectionId: string, setIds?: string[]) {
  return db
    .select({
      setId: achievementSummary.setId,
      service: achievementSummary.service,
      version: achievementSummary.version,
      hasGroups: achievementSummary.hasGroups,
      sourceUpdatedAt: achievementSummary.sourceUpdatedAt,
      state: achievementList.state,
      loadedAt: achievementList.loadedAt,
      loadedUpdatedAt: achievementList.loadedUpdatedAt,
      lastPlayedAt: importItem.lastPlayedAt,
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
    .leftJoin(
      achievementList,
      and(
        eq(achievementList.connectionId, achievementSummary.connectionId),
        eq(achievementList.setId, achievementSummary.setId),
      ),
    )
    .where(
      and(
        eq(connection.userId, userId),
        eq(achievementSummary.connectionId, connectionId),
        eq(importItem.state, "matched"),
        setIds === undefined ? undefined : inArray(achievementSummary.setId, setIds),
      ),
    )
    .all()
    .map(({ loadedAt, ...row }): SetToLoad => ({
      ...row,
      loaded: loadedAt !== null,
    }));
}

export const listSetsToLoad = (db: Db, userId: string, connectionId: string) =>
  setsOfConnection(db, userId, connectionId);

export const findSetToLoad = (db: Db, userId: string, connectionId: string, setId: string) =>
  setsOfConnection(db, userId, connectionId, [setId])[0];

/** Records where loading stands, keeping what an earlier load brought. */
export function setListState(
  db: Db,
  userId: string,
  connectionId: string,
  setIds: string[],
  state: AchievementListState,
): void {
  if (setIds.length === 0) return;
  db.transaction((tx) => {
    const live = tx
      .select({ id: connection.id })
      .from(connection)
      .where(and(eq(connection.userId, userId), eq(connection.id, connectionId)))
      .get();
    if (!live) return;
    for (const setId of setIds) {
      tx.insert(achievementList)
        .values({ connectionId, setId, state })
        .onConflictDoUpdate({
          target: [achievementList.connectionId, achievementList.setId],
          set: { state },
        })
        .run();
    }
  });
}

/** The version of a set's shared descriptions the server has, if any. */
export function findSetVersion(
  db: Db,
  provider: AchievementProvider,
  setId: string,
): string | undefined {
  return db
    .select({ version: achievementSet.version })
    .from(achievementSet)
    .where(and(eq(achievementSet.provider, provider), eq(achievementSet.setId, setId)))
    .get()?.version;
}

export interface NewAchievement {
  achievementId: string;
  position: number;
  groupId: string | null;
  type: string | null;
  hidden: boolean;
  nameEn: string;
  nameRu: string;
  detailEn: string;
  detailRu: string;
  iconUrl: string | null;
  iconKey: string | null;
  /** Gamerscore on Xbox, XP on Epic Games; the other services have no points. */
  points?: number | null;
}

export interface NewAchievementGroup {
  groupId: string;
  position: number;
  nameEn: string;
  nameRu: string;
}

/**
 * Replaces a set's shared descriptions. Rarity is kept: it comes with what people earned. So is
 * a description the service left empty but someone's earned achievement brought before.
 */
export function saveDefinitions(
  db: Db,
  provider: AchievementProvider,
  set: { setId: string; service: string; version: string; hasGroups: boolean },
  groups: NewAchievementGroup[],
  achievements: NewAchievement[],
  now: Date,
): void {
  const { setId } = set;
  db.transaction((tx) => {
    const before = new Map(
      tx
        .select({
          id: achievement.achievementId,
          rate: achievement.earnedRate,
          detailEn: achievement.detailEn,
          detailRu: achievement.detailRu,
        })
        .from(achievement)
        .where(and(eq(achievement.provider, provider), eq(achievement.setId, setId)))
        .all()
        .map((row) => [row.id, row]),
    );
    tx.delete(achievement)
      .where(and(eq(achievement.provider, provider), eq(achievement.setId, setId)))
      .run();
    tx.delete(achievementGroup)
      .where(and(eq(achievementGroup.provider, provider), eq(achievementGroup.setId, setId)))
      .run();
    for (const row of achievements) {
      const known = before.get(row.achievementId);
      tx.insert(achievement)
        .values({
          ...row,
          detailEn: row.detailEn === "" ? (known?.detailEn ?? "") : row.detailEn,
          detailRu: row.detailRu === "" ? (known?.detailRu ?? "") : row.detailRu,
          provider,
          setId,
          earnedRate: known?.rate ?? null,
        })
        .run();
    }
    for (const row of groups) {
      tx.insert(achievementGroup)
        .values({ ...row, provider, setId })
        .run();
    }
    tx.insert(achievementSet)
      .values({ ...set, provider, fetchedAt: now })
      .onConflictDoUpdate({
        target: [achievementSet.provider, achievementSet.setId],
        set: {
          service: set.service,
          version: set.version,
          hasGroups: set.hasGroups,
          fetchedAt: now,
        },
      })
      .run();
  });
}

/**
 * Counts a set anew for everyone with its list loaded. The descriptions are shared, so once they
 * change, the game has another number of achievements for the others too, whatever their own last
 * sync said.
 */
export function recountSet(db: Db, provider: AchievementProvider, setId: string): void {
  db.transaction((tx) => {
    const current = tx
      .select({ id: achievement.achievementId })
      .from(achievement)
      .where(and(eq(achievement.provider, provider), eq(achievement.setId, setId)))
      .all();
    const ids = new Set(current.map(({ id }) => id));
    const loaded = tx
      .select({ connectionId: achievementList.connectionId })
      .from(achievementList)
      .innerJoin(connection, eq(connection.id, achievementList.connectionId))
      .where(
        and(
          eq(connection.provider, provider),
          eq(achievementList.setId, setId),
          isNotNull(achievementList.loadedAt),
        ),
      )
      .all();
    for (const { connectionId } of loaded) {
      const earned = tx
        .select({ id: achievementEarned.achievementId })
        .from(achievementEarned)
        .where(
          and(eq(achievementEarned.connectionId, connectionId), eq(achievementEarned.setId, setId)),
        )
        .all()
        .filter(({ id }) => ids.has(id)).length;
      tx.update(achievementSummary)
        .set({
          earned,
          total: ids.size,
          progress: ids.size === 0 ? 0 : Math.floor((earned * 100) / ids.size),
        })
        .where(
          and(
            eq(achievementSummary.connectionId, connectionId),
            eq(achievementSummary.setId, setId),
          ),
        )
        .run();
    }
  });
}

export interface AchievementDetail {
  achievementId: string;
  detailEn: string;
  detailRu: string;
}

/**
 * Fills in descriptions the shared list lacks. Steam tells the text of a hidden achievement
 * only to those who earned it, and it is the same for everyone after.
 */
export function saveDetails(
  db: Db,
  provider: AchievementProvider,
  setId: string,
  details: AchievementDetail[],
): void {
  db.transaction((tx) => {
    for (const { achievementId, detailEn, detailRu } of details) {
      tx.update(achievement)
        .set({ detailEn, detailRu })
        .where(
          and(
            eq(achievement.provider, provider),
            eq(achievement.setId, setId),
            eq(achievement.achievementId, achievementId),
          ),
        )
        .run();
    }
  });
}

/** A set's shared descriptions as stored, in the service's order. */
export function listSetDefinitions(db: Db, provider: AchievementProvider, setId: string) {
  return db
    .select({
      achievementId: achievement.achievementId,
      hidden: achievement.hidden,
      nameEn: achievement.nameEn,
      nameRu: achievement.nameRu,
      detailEn: achievement.detailEn,
      detailRu: achievement.detailRu,
      iconUrl: achievement.iconUrl,
    })
    .from(achievement)
    .where(and(eq(achievement.provider, provider), eq(achievement.setId, setId)))
    .orderBy(asc(achievement.position))
    .all();
}

export interface EarnedAchievement {
  achievementId: string;
  earned: boolean;
  earnedAt: Date | null;
  rate: number | null;
}

/**
 * Replaces what the person has of a set and marks the list loaded. A connection taken away
 * meanwhile gets nothing written: it keeps what it had.
 */
export function saveEarned(
  db: Db,
  userId: string,
  connectionId: string,
  set: { provider: AchievementProvider; setId: string; loadedUpdatedAt: string | null },
  earned: EarnedAchievement[],
  now: Date,
): boolean {
  const { provider, setId } = set;
  return db.transaction((tx) => {
    const live = tx
      .select({ status: connection.status })
      .from(connection)
      .where(and(eq(connection.userId, userId), eq(connection.id, connectionId)))
      .get();
    if (!live || live.status === "disconnected") return false;
    tx.delete(achievementEarned)
      .where(
        and(eq(achievementEarned.connectionId, connectionId), eq(achievementEarned.setId, setId)),
      )
      .run();
    for (const { achievementId, earned: has, earnedAt, rate } of earned) {
      // A row means earned; its date may be unknown.
      if (has) {
        tx.insert(achievementEarned).values({ connectionId, setId, achievementId, earnedAt }).run();
      }
      if (rate !== null) {
        tx.update(achievement)
          .set({ earnedRate: rate })
          .where(
            and(
              eq(achievement.provider, provider),
              eq(achievement.setId, setId),
              eq(achievement.achievementId, achievementId),
            ),
          )
          .run();
      }
    }
    const loaded = { state: "ready" as const, loadedAt: now, loadedUpdatedAt: set.loadedUpdatedAt };
    tx.insert(achievementList)
      .values({ connectionId, setId, ...loaded })
      .onConflictDoUpdate({
        target: [achievementList.connectionId, achievementList.setId],
        set: loaded,
      })
      .run();
    return true;
  });
}

export interface GameAchievementSet {
  connectionId: string;
  provider: AchievementProvider;
  connectionStatus: (typeof connection.$inferSelect)["status"];
  setId: string;
  name: string;
  platform: string;
  earned: number;
  total: number;
  version: string;
  hasGroups: boolean;
  sourceUpdatedAt: string | null;
  state: AchievementListState | null;
  loaded: boolean;
  loadedUpdatedAt: string | null;
}

/** The sets of one game in the person's collection, from every connection it came from. */
export function listGameSets(db: Db, userId: string, gameId: string): GameAchievementSet[] {
  return db
    .select({
      connectionId: achievementSummary.connectionId,
      provider: connection.provider,
      connectionStatus: connection.status,
      setId: achievementSummary.setId,
      name: achievementSummary.name,
      platform: achievementSummary.platform,
      earned: achievementSummary.earned,
      total: achievementSummary.total,
      version: achievementSummary.version,
      hasGroups: achievementSummary.hasGroups,
      sourceUpdatedAt: achievementSummary.sourceUpdatedAt,
      state: achievementList.state,
      loadedAt: achievementList.loadedAt,
      loadedUpdatedAt: achievementList.loadedUpdatedAt,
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
    .leftJoin(
      achievementList,
      and(
        eq(achievementList.connectionId, achievementSummary.connectionId),
        eq(achievementList.setId, achievementSummary.setId),
      ),
    )
    .where(
      and(
        eq(connection.userId, userId),
        eq(importItem.gameId, gameId),
        eq(importItem.state, "matched"),
      ),
    )
    .orderBy(achievementSummary.name, achievementSummary.platform)
    .all()
    .map(({ loadedAt, ...row }) => ({ ...row, loaded: loadedAt !== null }));
}

/** A set's shared descriptions, in the service's order, with what this connection earned. */
export function listSetAchievements(
  db: Db,
  userId: string,
  connectionId: string,
  provider: AchievementProvider,
  setId: string,
) {
  const owned = db
    .select({ id: connection.id })
    .from(connection)
    .where(and(eq(connection.userId, userId), eq(connection.id, connectionId)))
    .get();
  if (!owned) return { groups: [], achievements: [] };
  const groups = db
    .select()
    .from(achievementGroup)
    .where(and(eq(achievementGroup.provider, provider), eq(achievementGroup.setId, setId)))
    .orderBy(asc(achievementGroup.position))
    .all();
  const achievements = db
    .select({
      achievementId: achievement.achievementId,
      groupId: achievement.groupId,
      type: achievement.type,
      hidden: achievement.hidden,
      nameEn: achievement.nameEn,
      nameRu: achievement.nameRu,
      detailEn: achievement.detailEn,
      detailRu: achievement.detailRu,
      iconKey: achievement.iconKey,
      earnedRate: achievement.earnedRate,
      points: achievement.points,
      earnedAt: achievementEarned.earnedAt,
      earnedRow: achievementEarned.achievementId,
    })
    .from(achievement)
    .leftJoin(
      achievementEarned,
      and(
        eq(achievementEarned.connectionId, connectionId),
        eq(achievementEarned.setId, achievement.setId),
        eq(achievementEarned.achievementId, achievement.achievementId),
      ),
    )
    .where(and(eq(achievement.provider, provider), eq(achievement.setId, setId)))
    .orderBy(asc(achievement.position))
    .all()
    .map(({ earnedRow, ...row }) => ({ ...row, earned: earnedRow !== null }));
  return { groups, achievements };
}

/** The address an icon was named after, for the server to fetch it from. */
export function findIconUrl(db: Db, iconKey: string): string | undefined {
  return (
    db
      .select({ url: achievement.iconUrl })
      .from(achievement)
      .where(eq(achievement.iconKey, iconKey))
      .limit(1)
      .get()?.url ?? undefined
  );
}
