import { oc } from "@orpc/contract";
import { z } from "zod";
import { adminJobsContract } from "./jobs.js";
import { adminBackupsContract } from "./data.js";
import { languageSchema } from "./language.js";

export const nameSchema = z.string().trim().min(1).max(50);
export const emailSchema = z.string().trim().toLowerCase().max(254).check(z.email());
export const passwordSchema = z.string().min(8).max(128);
// Only has to match what is stored, so today's length rules say nothing about it.
const currentPasswordSchema = z.string().min(1).max(128);

const sessionUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["admin", "member"]),
  /** Null until the person picks one, and the browser's language stands in. */
  language: languageSchema.nullable(),
});

export const signInInput = z.object({ email: emailSchema, password: currentPasswordSchema });
export const createFirstAdminInput = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export const updateProfileInput = z.object({ name: nameSchema });
export const updateLanguageInput = z.object({ language: languageSchema });
export const changeEmailInput = z.object({
  newEmail: emailSchema,
  currentPassword: currentPasswordSchema,
});
export const changePasswordInput = z.object({
  currentPassword: currentPasswordSchema,
  newPassword: passwordSchema,
});

// Not limited: a mangled link has to end as "invalid link", not as a malformed request.
const linkInput = z.object({ token: z.string() });

export const acceptInviteInput = linkInput.extend({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export const resetPasswordInput = linkInput.extend({ password: passwordSchema });

const keyPartSchema = z.string().trim().min(1).max(200);
export const igdbKeysInput = z.object({ clientId: keyPartSchema, clientSecret: keyPartSchema });
export const steamKeyInput = z.object({ apiKey: keyPartSchema });
export const psnTokenInput = z.object({ npsso: keyPartSchema });

const role = z.enum(["admin", "member"]);
const userTarget = z.object({ userId: z.string() });
const timestamp = z.iso.datetime();
const createdLink = z.object({ url: z.string(), expiresAt: timestamp });
const keyProvider = z.enum(["igdb", "steam", "psn"]);
const keyStatus = z.enum(["missing", "stored", "environment", "undecryptable"]);
export type KeyProvider = z.infer<typeof keyProvider>;
export type KeyStatus = z.infer<typeof keyStatus>;
const keySaved = z.object({ verified: z.boolean() });
const keyErrors = { INVALID_KEY: { status: 400 }, KEY_IN_ENVIRONMENT: { status: 409 } };

/** The PlayStation token's lifetime is Sony's estimate, counted from when the server first saw it. */
const psnToken = z.object({ expiresAt: timestamp, refused: z.boolean() });
export type PsnTokenState = z.infer<typeof psnToken>;

/**
 * The admin's sign-in to Xbox. `waiting`: a code is on screen for microsoft.com/link. `revoked`
 * and `client_disabled`: Microsoft turned the sign-in down. `problem` says why the last wait
 * ended without a sign-in.
 */
const xboxSignIn = z.object({
  state: z.enum(["none", "waiting", "signed_in", "revoked", "client_disabled"]),
  userCode: z.string().nullable(),
  verificationUri: z.string().nullable(),
  expiresAt: timestamp.nullable(),
  gamertag: z.string().nullable(),
  signedInAt: timestamp.nullable(),
  problem: z.enum(["expired", "no_profile", "unreachable"]).nullable(),
});
export type XboxSignInState = z.infer<typeof xboxSignIn>;

const empty = z.object({});

const tooManyAttempts = {
  status: 429,
  data: z.object({ retryAfterSeconds: z.number().int().positive() }),
} as const;

export const authContract = {
  state: oc.route({ method: "GET", path: "/auth/state" }).output(
    z.object({
      setup: z.enum(["account", "keys", "done"]),
      user: sessionUser.nullable(),
    }),
  ),
  signIn: oc
    .route({ method: "POST", path: "/auth/sign-in" })
    .input(signInInput)
    .output(sessionUser)
    .errors({
      INVALID_CREDENTIALS: { status: 401 },
      TOO_MANY_ATTEMPTS: tooManyAttempts,
    }),
  signOut: oc.route({ method: "POST", path: "/auth/sign-out" }).output(empty),
  createFirstAdmin: oc
    .route({ method: "POST", path: "/auth/first-admin" })
    .input(createFirstAdminInput)
    .output(sessionUser)
    .errors({ ALREADY_SET_UP: { status: 409 } }),
  invitePreview: oc
    .route({ method: "POST", path: "/auth/invite-preview" })
    .input(linkInput)
    .output(empty)
    .errors({ INVALID_LINK: { status: 404 } }),
  acceptInvite: oc
    .route({ method: "POST", path: "/auth/accept-invite" })
    .input(acceptInviteInput)
    .output(sessionUser)
    .errors({ INVALID_LINK: { status: 404 }, EMAIL_TAKEN: { status: 409 } }),
  resetPreview: oc
    .route({ method: "POST", path: "/auth/reset-preview" })
    .input(linkInput)
    .output(empty)
    .errors({ INVALID_LINK: { status: 404 } }),
  resetPassword: oc
    .route({ method: "POST", path: "/auth/reset-password" })
    .input(resetPasswordInput)
    .output(sessionUser)
    .errors({ INVALID_LINK: { status: 404 } }),
  revokeOtherSessions: oc
    .route({ method: "POST", path: "/auth/revoke-other-sessions" })
    .output(z.object({ revoked: z.number().int().nonnegative() })),
  updateProfile: oc
    .route({ method: "POST", path: "/auth/profile" })
    .input(updateProfileInput)
    .output(sessionUser),
  updateLanguage: oc
    .route({ method: "POST", path: "/auth/language" })
    .input(updateLanguageInput)
    .output(sessionUser),
  changeEmail: oc
    .route({ method: "POST", path: "/auth/email" })
    .input(changeEmailInput)
    .output(sessionUser)
    .errors({
      WRONG_PASSWORD: { status: 400 },
      EMAIL_TAKEN: { status: 409 },
      TOO_MANY_ATTEMPTS: tooManyAttempts,
    }),
  changePassword: oc
    .route({ method: "POST", path: "/auth/password" })
    .input(changePasswordInput)
    .output(empty)
    .errors({ WRONG_PASSWORD: { status: 400 }, TOO_MANY_ATTEMPTS: tooManyAttempts }),
};

export const adminContract = {
  listUsers: oc
    .route({ method: "GET", path: "/admin/users" })
    .output(z.object({ users: z.array(sessionUser.omit({ language: true })) })),
  setUserRole: oc
    .route({ method: "POST", path: "/admin/users/role" })
    .input(userTarget.extend({ role }))
    .output(empty)
    .errors({ USER_NOT_FOUND: { status: 404 } }),
  deleteUser: oc
    .route({ method: "POST", path: "/admin/users/delete" })
    .input(userTarget)
    .output(empty)
    .errors({ USER_NOT_FOUND: { status: 404 } }),
  createResetLink: oc
    .route({ method: "POST", path: "/admin/users/reset-link" })
    .input(userTarget)
    .output(createdLink)
    .errors({ USER_NOT_FOUND: { status: 404 } }),
  listInvites: oc.route({ method: "GET", path: "/admin/invites" }).output(
    z.object({
      invites: z.array(z.object({ id: z.string(), createdAt: timestamp, expiresAt: timestamp })),
    }),
  ),
  createInvite: oc.route({ method: "POST", path: "/admin/invites" }).output(createdLink),
  revokeInvite: oc
    .route({ method: "POST", path: "/admin/invites/revoke" })
    .input(z.object({ id: z.string() }))
    .output(empty),
  listKeys: oc.route({ method: "GET", path: "/admin/keys" }).output(
    z.object({
      igdb: keyStatus,
      steam: keyStatus,
      psn: keyStatus,
      psnToken: psnToken.nullable(),
      xbox: xboxSignIn,
    }),
  ),
  setIgdbKeys: oc
    .route({ method: "POST", path: "/admin/keys/igdb" })
    .input(igdbKeysInput)
    .output(keySaved)
    .errors(keyErrors),
  setSteamKey: oc
    .route({ method: "POST", path: "/admin/keys/steam" })
    .input(steamKeyInput)
    .output(keySaved)
    .errors(keyErrors),
  setPsnToken: oc
    .route({ method: "POST", path: "/admin/keys/psn" })
    .input(psnTokenInput)
    .output(keySaved)
    .errors(keyErrors),
  /** Shows a code for microsoft.com/link, the same one again while it still holds. */
  xboxSignIn: oc
    .route({ method: "POST", path: "/admin/keys/xbox/sign-in" })
    .output(xboxSignIn)
    .errors({ XBOX_UNREACHABLE: { status: 502 } }),
  xboxSignInCancel: oc
    .route({ method: "POST", path: "/admin/keys/xbox/cancel" })
    .output(xboxSignIn),
  /** What the admin should hear about on the home screen; null when there is nothing. */
  notices: oc.route({ method: "GET", path: "/admin/notices" }).output(
    z.object({
      psnToken: psnToken.nullable(),
      /** Microsoft turned the Xbox sign-in down. */
      xboxSignIn: z.enum(["revoked", "client_disabled"]).nullable(),
    }),
  ),
  deleteKey: oc
    .route({ method: "POST", path: "/admin/keys/delete" })
    .input(z.object({ provider: keyProvider }))
    .output(empty)
    .errors({ KEY_IN_ENVIRONMENT: { status: 409 } }),
  finishSetup: oc.route({ method: "POST", path: "/admin/finish-setup" }).output(empty),
  jobs: adminJobsContract,
  backups: adminBackupsContract,
};
