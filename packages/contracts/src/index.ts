import { adminContract, authContract } from "./auth.js";
import { catalogContract } from "./catalog.js";
import { connectionsContract } from "./connections.js";
import { dataContract } from "./data.js";
import { diaryContract, playthroughContract } from "./diary.js";
import { libraryContract } from "./library.js";
import { statsContract } from "./stats.js";
import { systemContract } from "./system.js";

export {
  acceptInviteInput,
  changeEmailInput,
  changePasswordInput,
  createFirstAdminInput,
  igdbKeysInput,
  psnTokenInput,
  resetPasswordInput,
  signInInput,
  steamKeyInput,
  updateLanguageInput,
  updateProfileInput,
} from "./auth.js";
export { LANGUAGES, languageSchema } from "./language.js";
export type { Language } from "./language.js";

export type { KeyProvider, KeyStatus, PsnTokenState, XboxSignInState } from "./auth.js";

export { catalogSearchInput, imageIdSchema, imageKindSchema, SEARCH_LIMIT_MAX } from "./catalog.js";
export type { GameSummary, ImageKind, SearchGame } from "./catalog.js";

export {
  BULK_MAX,
  LIBRARY_PAGE_SIZE,
  libraryBulkStatusInput,
  libraryListInput,
  librarySetInput,
  librarySelectionSchema,
  librarySetNoteInput,
  librarySortSchema,
  libraryStatusSchema,
  libraryViewSchema,
  diaryViewSchema,
  NOTE_MAX_LENGTH,
} from "./library.js";
export type {
  LibraryEntry,
  LibraryItem,
  LibrarySelection,
  LibrarySort,
  LibraryStatus,
  LibraryView,
  DiaryView,
  ViewSettings,
} from "./library.js";

export {
  achievementLanguageSchema,
  achievementListStateSchema,
  connectInput,
  connectionProviderSchema,
  connectionStatusSchema,
  IMPORT_ITEMS_PAGE_SIZE,
  importItemStateSchema,
  importItemsInput,
  EPIC_TEXT_MAX_LENGTH,
  PROFILE_INPUT_MAX_LENGTH,
  RECENT_GAMES_LIMIT,
} from "./connections.js";
export type {
  AchievementGroup,
  AchievementItem,
  AchievementListState,
  AchievementSet,
  ConnectionCard,
  ConnectionItem,
  ConnectionProvider,
  ProfileProvider,
  ConnectionStatus,
  ImportItem,
  ImportItemState,
  RecentGame,
} from "./connections.js";

export {
  DAY_MINUTES,
  DIARY_TEXT_MAX_LENGTH,
  diaryAddInput,
  diaryFeedInput,
  diaryRangeInput,
  diaryUpdateInput,
  FEED_FOLD_OVER,
  FEED_PAGE_DAYS,
  RANGE_MAX_DAYS,
  STRIP_DAYS,
  PLAYTHROUGH_NOTE_MAX_LENGTH,
  playthroughAddInput,
  playthroughResultSchema,
  playthroughUpdateInput,
} from "./diary.js";
export type {
  DiaryNote,
  FeedDay,
  FeedItem,
  Playthrough,
  PlaythroughResult,
  StripDay,
} from "./diary.js";

export {
  STATS_TOP_GAMES,
  STATS_YEAR_COVERS,
  statsBlockSchema,
  statsOverviewSchema,
  statsYearBlockSchema,
  statsYearSchema,
} from "./stats.js";
export type { StatsBlock, StatsOverview, StatsYear, StatsYearBlock } from "./stats.js";

export {
  BACKUPS_KEPT,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  exportFileSchema,
  IMPORT_MAX_BYTES,
  importRefusalSchema,
} from "./data.js";
export type {
  BackupItem,
  BackupKind,
  ExportActivity,
  ExportChange,
  ExportConnection,
  ExportEntry,
  ExportFile,
  ExportGame,
  ExportItem,
  ExportSnapshot,
  ImportRefusal,
  ImportStatus,
} from "./data.js";

export { FAILED_JOBS_LIMIT, jobPayloads, jobTypeSchema } from "./jobs.js";
export type { FailedJobItem, JobPayload, JobType } from "./jobs.js";

export const contract = {
  admin: adminContract,
  auth: authContract,
  catalog: catalogContract,
  connections: connectionsContract,
  data: dataContract,
  diary: diaryContract,
  library: libraryContract,
  playthrough: playthroughContract,
  stats: statsContract,
  system: systemContract,
};
