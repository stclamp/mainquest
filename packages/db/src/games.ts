import { randomUUIDv7 } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./client.js";
import { game, gameExternalId } from "./schema.js";

const PROVIDER_IGDB = "igdb";

export type NewIgdbGame = Omit<typeof game.$inferInsert, "id" | "fetchedAt"> & { igdbId: string };

/**
 * Writes every game in one transaction and answers with their IDs, in the order given.
 * A game seen before keeps its row, so the address of its page never changes.
 */
export function saveIgdbGames(db: Db, games: NewIgdbGame[], fetchedAt: Date): string[] {
  return db.transaction((tx) =>
    games.map(({ igdbId, ...fields }) => {
      const known = tx
        .select({ gameId: gameExternalId.gameId })
        .from(gameExternalId)
        .where(
          and(eq(gameExternalId.provider, PROVIDER_IGDB), eq(gameExternalId.externalId, igdbId)),
        )
        .get();

      if (known) {
        tx.update(game)
          .set({ ...fields, fetchedAt })
          .where(eq(game.id, known.gameId))
          .run();
        return known.gameId;
      }

      const id = randomUUIDv7();
      tx.insert(game)
        .values({ ...fields, id, fetchedAt })
        .run();
      tx.insert(gameExternalId)
        .values({ gameId: id, provider: PROVIDER_IGDB, externalId: igdbId })
        .run();
      return id;
    }),
  );
}

export function findGame(db: Db, id: string) {
  return db.select().from(game).where(eq(game.id, id)).get();
}

/** Keeps the order of `ids`: it carries the ranking of a search. */
export function findGames(db: Db, ids: string[]) {
  const rows = db.select().from(game).where(inArray(game.id, ids)).all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export function isCoverKnown(db: Db, imageId: string): boolean {
  const row = db
    .select({ id: game.id })
    .from(game)
    .where(eq(game.coverImageId, imageId))
    .limit(1)
    .get();
  return row !== undefined;
}

export function isLogoKnown(db: Db, imageId: string): boolean {
  const row = db
    .select({ id: game.id })
    .from(game)
    .where(eq(game.logoImageId, imageId))
    .limit(1)
    .get();
  return row !== undefined;
}

export function isBackgroundKnown(db: Db, imageId: string): boolean {
  const row = db
    .select({ id: game.id })
    .from(game)
    .where(eq(game.backgroundImageId, imageId))
    .limit(1)
    .get();
  return row !== undefined;
}

type Provider = (typeof gameExternalId.$inferSelect)["provider"];

/** The games already known under these store IDs, by store ID. */
export function findGamesByExternalIds(
  db: Db,
  provider: Provider,
  externalIds: string[],
): Map<string, string> {
  if (externalIds.length === 0) return new Map();
  const rows = db
    .select({ externalId: gameExternalId.externalId, gameId: gameExternalId.gameId })
    .from(gameExternalId)
    .where(
      and(eq(gameExternalId.provider, provider), inArray(gameExternalId.externalId, externalIds)),
    )
    .all();
  return new Map(rows.map(({ externalId, gameId }) => [externalId, gameId]));
}

/** Records that a store sells `gameId` under `externalId`. A link that exists stays as it is. */
export function linkExternalId(db: Db, gameId: string, provider: Provider, externalId: string) {
  db.insert(gameExternalId).values({ gameId, provider, externalId }).onConflictDoNothing().run();
}
