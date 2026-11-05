import { oc } from "@orpc/contract";
import { z } from "zod";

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
});

export const signInInput = z.object({ email: emailSchema, password: currentPasswordSchema });
export const createFirstAdminInput = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export const updateProfileInput = z.object({ name: nameSchema });
export const changeEmailInput = z.object({
  newEmail: emailSchema,
  currentPassword: currentPasswordSchema,
});
export const changePasswordInput = z.object({
  currentPassword: currentPasswordSchema,
  newPassword: passwordSchema,
});

const empty = z.object({});

export const authContract = {
  state: oc.route({ method: "GET", path: "/auth/state" }).output(
    z.object({
      setup: z.enum(["account", "done"]),
      user: sessionUser.nullable(),
    }),
  ),
  signIn: oc
    .route({ method: "POST", path: "/auth/sign-in" })
    .input(signInInput)
    .output(sessionUser)
    .errors({
      INVALID_CREDENTIALS: { status: 401 },
      TOO_MANY_ATTEMPTS: {
        status: 429,
        data: z.object({ retryAfterSeconds: z.number().int().positive() }),
      },
    }),
  signOut: oc.route({ method: "POST", path: "/auth/sign-out" }).output(empty),
  createFirstAdmin: oc
    .route({ method: "POST", path: "/auth/first-admin" })
    .input(createFirstAdminInput)
    .output(sessionUser)
    .errors({ ALREADY_SET_UP: { status: 409 } }),
  revokeOtherSessions: oc
    .route({ method: "POST", path: "/auth/revoke-other-sessions" })
    .output(z.object({ revoked: z.number().int().nonnegative() })),
  updateProfile: oc
    .route({ method: "POST", path: "/auth/profile" })
    .input(updateProfileInput)
    .output(sessionUser),
  changeEmail: oc
    .route({ method: "POST", path: "/auth/email" })
    .input(changeEmailInput)
    .output(sessionUser)
    .errors({ WRONG_PASSWORD: { status: 400 }, EMAIL_TAKEN: { status: 409 } }),
  changePassword: oc
    .route({ method: "POST", path: "/auth/password" })
    .input(changePasswordInput)
    .output(empty)
    .errors({ WRONG_PASSWORD: { status: 400 } }),
};

export const adminContract = {
  listUsers: oc
    .route({ method: "GET", path: "/admin/users" })
    .output(z.object({ users: z.array(sessionUser) })),
};
