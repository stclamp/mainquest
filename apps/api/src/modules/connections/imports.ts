import {
  findGamePlaytime,
  findGameTrophies,
  listServices,
  markImportsRemoved,
  markImportsRestored,
  markManyImportsRemoved,
  sumMinutes,
} from "@mainquest/db";
import type { Db } from "@mainquest/db";

/** What the collection needs to know about imported games, without reaching into imports itself. */
export function createImportRecords(db: Db) {
  return {
    minutesByGame: (userId: string, gameIds: string[]) => sumMinutes(db, userId, gameIds),
    servicesByGame: (userId: string, gameIds: string[]) => listServices(db, userId, gameIds),
    gamePlaytime: (userId: string, gameId: string) => findGamePlaytime(db, userId, gameId),
    gameTrophies: (userId: string, gameId: string) => findGameTrophies(db, userId, gameId),
    /** The game left the collection by hand, so a sync must not put it back. */
    onRemoved: (userId: string, gameId: string) => {
      markImportsRemoved(db, userId, gameId);
    },
    onManyRemoved: (userId: string, gameIds: string[]) => {
      markManyImportsRemoved(db, userId, gameIds);
    },
    /** The game came back by hand, so it counts as imported again. */
    onAdded: (userId: string, gameId: string) => {
      markImportsRestored(db, userId, gameId);
    },
  };
}

export type ImportRecords = ReturnType<typeof createImportRecords>;
