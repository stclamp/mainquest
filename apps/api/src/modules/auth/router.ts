import { hasUsers } from "@mainquest/db";
import { open, signedIn } from "../../orpc.js";
import type { RequestContext } from "../../orpc.js";

function setupStage({ db, keys }: RequestContext) {
  if (!hasUsers(db)) return "account";
  return keys.isSetupDone() ? "done" : "keys";
}

export const authRouter = {
  state: open.auth.state.handler(async ({ context }) => {
    const session = await context.auth.getSession(context.requestHeaders, context.responseHeaders);
    return { setup: setupStage(context), user: session?.user ?? null };
  }),

  signIn: open.auth.signIn.handler(async ({ context, input, errors }) => {
    const waitSeconds = context.limits.signIn.begin(input.email);
    if (waitSeconds > 0) {
      throw errors.TOO_MANY_ATTEMPTS({ data: { retryAfterSeconds: waitSeconds } });
    }

    const user = await context.auth.signIn(input, context.requestHeaders, context.responseHeaders);
    if (!user) throw errors.INVALID_CREDENTIALS();

    context.limits.signIn.succeed(input.email);
    return user;
  }),

  createFirstAdmin: open.auth.createFirstAdmin.handler(async ({ context, input, errors }) => {
    const user = await context.auth.createFirstAdmin(
      input,
      context.requestHeaders,
      context.responseHeaders,
    );
    if (!user) throw errors.ALREADY_SET_UP();
    return user;
  }),

  invitePreview: open.auth.invitePreview.handler(({ context, input, errors }) => {
    if (!context.auth.isLinkActive("invite", input.token)) throw errors.INVALID_LINK();
    return {};
  }),

  acceptInvite: open.auth.acceptInvite.handler(async ({ context, input, errors }) => {
    const result = await context.auth.acceptInvite(
      input,
      context.requestHeaders,
      context.responseHeaders,
    );
    if (result === "invalid") throw errors.INVALID_LINK();
    if (result === "taken") throw errors.EMAIL_TAKEN();
    return result;
  }),

  resetPreview: open.auth.resetPreview.handler(({ context, input, errors }) => {
    if (!context.auth.isLinkActive("reset", input.token)) throw errors.INVALID_LINK();
    return {};
  }),

  resetPassword: open.auth.resetPassword.handler(async ({ context, input, errors }) => {
    const user = await context.auth.resetPassword(
      input,
      context.requestHeaders,
      context.responseHeaders,
    );
    if (!user) throw errors.INVALID_LINK();
    return user;
  }),

  signOut: signedIn.auth.signOut.handler(async ({ context }) => {
    await context.auth.signOut(context.requestHeaders, context.responseHeaders);
    return {};
  }),

  revokeOtherSessions: signedIn.auth.revokeOtherSessions.handler(async ({ context }) => ({
    revoked: await context.auth.endOtherSessions(context.session.user.id, context.session.token),
  })),

  updateProfile: signedIn.auth.updateProfile.handler(({ context, input }) =>
    context.auth.updateName(context.session.user.id, input.name),
  ),

  updateLanguage: signedIn.auth.updateLanguage.handler(({ context, input }) =>
    context.auth.updateLanguage(context.session.user.id, input.language),
  ),

  changeEmail: signedIn.auth.changeEmail.handler(async ({ context, input, errors }) => {
    const userId = context.session.user.id;
    const waitSeconds = context.limits.currentPassword.begin(userId);
    if (waitSeconds > 0) {
      throw errors.TOO_MANY_ATTEMPTS({ data: { retryAfterSeconds: waitSeconds } });
    }

    const result = await context.auth.changeEmail(userId, input);
    if (result === "wrong-password") throw errors.WRONG_PASSWORD();
    context.limits.currentPassword.succeed(userId);
    if (result === "taken") throw errors.EMAIL_TAKEN();
    return result;
  }),

  changePassword: signedIn.auth.changePassword.handler(async ({ context, input, errors }) => {
    const userId = context.session.user.id;
    const waitSeconds = context.limits.currentPassword.begin(userId);
    if (waitSeconds > 0) {
      throw errors.TOO_MANY_ATTEMPTS({ data: { retryAfterSeconds: waitSeconds } });
    }

    const changed = await context.auth.changePassword(userId, context.session.token, input);
    if (!changed) throw errors.WRONG_PASSWORD();
    context.limits.currentPassword.succeed(userId);
    return {};
  }),
};
