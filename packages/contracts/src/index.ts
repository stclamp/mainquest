import { adminContract, authContract } from "./auth.js";
import { catalogContract } from "./catalog.js";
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
export type { GameSummary, ImageKind } from "./catalog.js";

export const contract = {
  admin: adminContract,
  auth: authContract,
  catalog: catalogContract,
  system: systemContract,
};
