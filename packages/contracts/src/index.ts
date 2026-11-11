import { adminContract, authContract } from "./auth.js";
import { catalogContract } from "./catalog.js";
import { connectionsContract } from "./connections.js";
import { libraryContract } from "./library.js";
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
  updateProfileInput,
} from "./auth.js";

export type { KeyProvider, KeyStatus, PsnTokenState } from "./auth.js";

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
  NOTE_MAX_LENGTH,
} from "./library.js";
export type {
  LibraryEntry,
  LibraryItem,
  LibrarySelection,
  LibrarySort,
  LibraryStatus,
  LibraryView,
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
  ConnectionStatus,
  ImportItem,
  ImportItemState,
  RecentGame,
} from "./connections.js";

export { FAILED_JOBS_LIMIT, jobPayloads, jobTypeSchema } from "./jobs.js";
export type { FailedJobItem, JobPayload, JobType } from "./jobs.js";

export const contract = {
  admin: adminContract,
  auth: authContract,
  catalog: catalogContract,
  connections: connectionsContract,
  library: libraryContract,
  system: systemContract,
};
