import { adminContract, authContract } from "./auth.js";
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

export const contract = {
  admin: adminContract,
  auth: authContract,
  system: systemContract,
};
