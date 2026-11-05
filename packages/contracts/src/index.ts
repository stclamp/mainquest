import { adminContract, authContract } from "./auth.js";
import { systemContract } from "./system.js";

export {
  changeEmailInput,
  changePasswordInput,
  createFirstAdminInput,
  signInInput,
  updateProfileInput,
} from "./auth.js";

export const contract = {
  admin: adminContract,
  auth: authContract,
  system: systemContract,
};
