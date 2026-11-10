import { adminContract, authContract } from "./auth.js";
import { catalogContract } from "./catalog.js";
import { libraryContract } from "./library.js";
import { systemContract } from "./system.js";

export {
  acceptInviteInput,
  changeEmailInput,
  changePasswordInput,
  createFirstAdminInput,
  igdbKeysInput,
  resetPasswordInput,
  signInInput,
  steamKeyInput,
  updateProfileInput,
} from "./auth.js";

export type { KeyProvider, KeyStatus } from "./auth.js";

export { catalogSearchInput, imageIdSchema, imageKindSchema, SEARCH_LIMIT_MAX } from "./catalog.js";
export type { GameSummary, ImageKind, SearchGame } from "./catalog.js";

export {
  LIBRARY_PAGE_SIZE,
  libraryListInput,
  librarySetInput,
  librarySetNoteInput,
  librarySortSchema,
  libraryStatusSchema,
  libraryViewSchema,
  NOTE_MAX_LENGTH,
} from "./library.js";
export type {
  LibraryEntry,
  LibraryItem,
  LibrarySort,
  LibraryStatus,
  LibraryView,
  ViewSettings,
} from "./library.js";

export { FAILED_JOBS_LIMIT, jobPayloads, jobTypeSchema } from "./jobs.js";
export type { FailedJobItem, JobPayload, JobType } from "./jobs.js";

export const contract = {
  admin: adminContract,
  auth: authContract,
  catalog: catalogContract,
  library: libraryContract,
  system: systemContract,
};
