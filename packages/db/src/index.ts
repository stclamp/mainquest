import { existsSync } from "node:fs";
import path from "node:path";
import { createDb, openSqlite } from "./client.js";
import type { Db } from "./client.js";
import { defaultMigrationsFolder, runMigrations } from "./migrate.js";

export { createDb, inTransaction, openSqlite } from "./client.js";
export type { Db } from "./client.js";
export { runMigrations } from "./migrate.js";
export {
  createAuthLink,
  deleteInvite,
  findActiveLink,
  listActiveInvites,
  markLinkUsed,
} from "./auth-links.js";
export {
  account,
  achievement,
  activity,
  achievementEarned,
  achievementGroup,
  achievementList,
  achievementSet,
  achievementSummary,
  authLink,
  connection,
  CONNECTION_STATUSES,
  dataImport,
  diaryEntry,
  game,
  gameExternalId,
  importItem,
  instanceSetting,
  job,
  libraryEntry,
  playthrough,
  playtimeChange,
  playtimeSnapshot,
  providerUsage,
  session,
  user,
  verification,
} from "./schema.js";
export type { GamePlatform } from "./schema.js";
export {
  findExternalId,
  findGame,
  findGames,
  findGamesByExternalIds,
  isBackgroundKnown,
  isCoverKnown,
  isLogoKnown,
  linkExternalId,
  saveIgdbGames,
  saveSummaryRu,
} from "./games.js";
export type { NewIgdbGame } from "./games.js";
export {
  countEntries,
  deleteEntry,
  deleteSelectedEntries,
  findEntries,
  findEntry,
  findSpotlight,
  insertEntry,
  insertEntryIfMissing,
  listCoverIds,
  listEntries,
  updateEntry,
  updateEntryNote,
  updateSelectedStatus,
} from "./library.js";
export type { EntryFields, EntryListOptions, EntryPosition, EntrySelection } from "./library.js";
export {
  deleteSetting,
  getSetting,
  getUserSetting,
  setSetting,
  setUserSetting,
} from "./settings.js";
export type { UserSetting } from "./settings.js";
export {
  claimNextJob,
  completeJob,
  countPendingJobs,
  deleteFinishedJobs,
  extendJobLease,
  failJob,
  findLatestJob,
  insertJob,
  listFailedJobs,
  releaseExpiredJobs,
  rescheduleJob,
  retryFailedJob,
  deferJob,
} from "./jobs.js";
export type { FailedJob, JobRow, JobStatus, NewJob } from "./jobs.js";
export {
  bindItem,
  buildPendingChanges,
  countItemsByState,
  countMatchedGames,
  countMatchedPortion,
  deleteConnection,
  dismissRecentHints,
  findConnection,
  findConnectionByAccount,
  findFirstSnapshotDate,
  findGamePlaytime,
  findGameTrophies,
  findLiveConnection,
  insertConnection,
  addSkippedItems,
  isItemUnmatched,
  listImportItems,
  setItemStoreId,
  isRunLive,
  listAchievementsChecked,
  listConnectionsToSync,
  listCredentials,
  listItemsInState,
  listPendingItems,
  listRecentlyStarted,
  listSummaryCounts,
  listTrophySummaries,
  listTrophySetOwners,
  markAchievementsChecked,
  markImportsRemoved,
  markImportsRestored,
  markManyImportsRemoved,
  moveItem,
  replaceCredentials,
  saveOwnedGames,
  saveSummaryCounts,
  saveTrophySummaries,
  setItemMatched,
  setItemsUnmatched,
  signOutConnection,
  listServices,
  sumMinutes,
  updateConnection,
  updateRun,
} from "./connections.js";
export type {
  ConnectionProvider,
  ConnectionRow,
  ConnectionStatus,
  ImportItemRow,
  ImportState,
  ItemPosition,
  MatchedBy,
  NewConnection,
  ChangesOf,
  OwnedGame,
  StoredChange,
  StoredSnapshot,
  SummaryCounts,
  TrophySummary,
} from "./connections.js";
export { findUserIdByEmail, hasUsers, listUsers } from "./users.js";
export type { MigrateOptions } from "./migrate.js";
export { backupDatabase, listBackups } from "./backup.js";
export type { BackupFile, BackupKind } from "./backup.js";
export {
  findAccount,
  findDataImport,
  findLatestDataImport,
  insertDataImport,
  isLibraryEmpty,
  listEntriesDiary,
  listEntriesPlaythroughs,
  listExportConnections,
  listExportGames,
  listItemNames,
  pageExportActivity,
  pageExportChanges,
  pageExportEntries,
  pageExportItems,
  pageExportSnapshots,
  updateDataImport,
  writeImportedData,
} from "./data.js";
export type {
  DataImportRow,
  ImportedActivity,
  ImportedConnection,
  ImportedData,
  ImportedEntry,
  ImportedSettings,
} from "./data.js";

const DATABASE_FILE = "mainquest.db";
const BACKUP_DIR = "backups";

/** Where copies of the database are kept: by hand, by the command and before migrations. */
export function backupDirOf(dataDir: string): string {
  return path.join(dataDir, BACKUP_DIR);
}

/**
 * Opens the database of a running server from a second process. Skips migrations:
 * those belong to the server, and they would copy the whole database first.
 */
export function openExistingDatabase(dataDir: string): Db {
  const file = path.join(dataDir, DATABASE_FILE);
  if (!existsSync(file)) throw new Error(`No database at ${file}`);
  return createDb(openSqlite(file));
}

/** Opens the database in `dataDir`, creating it if needed, and migrates it. */
export function initDatabase(dataDir: string): Db {
  const sqlite = openSqlite(path.join(dataDir, DATABASE_FILE));
  try {
    runMigrations(sqlite, {
      migrationsFolder: defaultMigrationsFolder,
      backupDir: path.join(dataDir, BACKUP_DIR),
    });
  } catch (error) {
    sqlite.close();
    throw error;
  }
  return createDb(sqlite);
}
export {
  addUsage,
  countUsage,
  findIconUrl,
  findSetToLoad,
  findSetVersion,
  listGameSets,
  listSetAchievements,
  listSetDefinitions,
  recountSet,
  listSetsToLoad,
  saveDefinitions,
  saveDetails,
  saveEarned,
  setListState,
} from "./achievements.js";
export type {
  AchievementDetail,
  AchievementListState,
  AchievementProvider,
  EarnedAchievement,
  GameAchievementSet,
  NewAchievement,
  NewAchievementGroup,
  SetToLoad,
} from "./achievements.js";
export {
  addImportedCount,
  changeDiaryEntry,
  changePlaythrough,
  findDiaryEntry,
  findEntryRef,
  findFeedStart,
  findFirstSnapshotDay,
  findPlaythrough,
  insertActivity,
  insertDiaryEntry,
  insertPlaythrough,
  listFeedActivity,
  listFeedEarned,
  listFeedNotes,
  listFeedPlaythroughs,
  listFeedSnapshots,
  listCompletedSets,
  listGamesPlaythroughs,
  listPlaythroughs,
  noteMinutes,
  removeDiaryEntry,
  removePlaythrough,
  replaceDayRating,
  sumNoteMinutes,
} from "./diary.js";
export type {
  ActivityKind,
  DiaryEntryRow,
  DiaryFields,
  FeedRange,
  PlaythroughFields,
  PlaythroughResultValue,
  PlaythroughRow,
} from "./diary.js";
export {
  findHoursSince,
  listEarnedMoments,
  listFinishedPlaythroughs,
  listImportedMinutes,
  listNotedMinutes,
  listPlayChanges,
  listStatsGames,
} from "./stats.js";
