import { deleteInvite, listActiveInvites, listUsers } from "@mainquest/db";
import { isNpssoRunningOut, npssoExpiresAt } from "@mainquest/domain";
import { ORPCError } from "@orpc/server";
import { adminOnly } from "../../orpc.js";
import { checkIgdbKeys } from "../../providers/igdb.js";
import type { KeyCheck } from "../../providers/key-check.js";
import type { KeyStore } from "./keys.js";
import { checkSteamKey } from "../../providers/steam.js";
import { issueInvite, issueReset } from "../auth/links.js";
import { adminBackupsRouter } from "../data/router.js";
import { adminJobsRouter } from "../jobs/router.js";

/** Answers for a key that passed or could not be judged: only a clear "no" stops the save. */
function saveAfterCheck(check: KeyCheck, save: () => void): { verified: boolean } | undefined {
  if (check === "invalid") return undefined;
  save();
  return { verified: check === "valid" };
}

function psnTokenState(keys: KeyStore, now: Date) {
  const token = keys.psnToken(now);
  if (!token) return null;
  return { expiresAt: npssoExpiresAt(token.savedAt).toISOString(), refused: token.refused };
}

export const adminRouter = {
  listUsers: adminOnly.admin.listUsers.handler(({ context }) => ({
    users: listUsers(context.db).map((row) => ({
      ...row,
      role: row.role === "admin" ? ("admin" as const) : ("member" as const),
    })),
  })),

  setUserRole: adminOnly.admin.setUserRole.handler(async ({ context, input, errors }) => {
    const { user } = context.session;
    const refusal = await context.auth.setRole(user.id, input.userId, input.role);
    if (refusal === "forbidden") throw new ORPCError("FORBIDDEN");
    if (refusal === "not-found") throw errors.USER_NOT_FOUND();
    return {};
  }),

  deleteUser: adminOnly.admin.deleteUser.handler(async ({ context, input, errors }) => {
    const refusal = await context.auth.deleteUser(context.session.user.id, input.userId);
    if (refusal === "forbidden") throw new ORPCError("FORBIDDEN");
    if (refusal === "not-found") throw errors.USER_NOT_FOUND();
    return {};
  }),

  createResetLink: adminOnly.admin.createResetLink.handler(async ({ context, input, errors }) => {
    const { user } = context.session;
    if (input.userId === user.id) throw new ORPCError("FORBIDDEN");
    if (!(await context.auth.userExists(input.userId))) throw errors.USER_NOT_FOUND();
    return issueReset(context.db, input.userId, context.appUrl, user.id);
  }),

  listInvites: adminOnly.admin.listInvites.handler(({ context }) => ({
    invites: listActiveInvites(context.db, new Date()).map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    })),
  })),

  createInvite: adminOnly.admin.createInvite.handler(({ context }) =>
    issueInvite(context.db, context.session.user.id, context.appUrl),
  ),

  revokeInvite: adminOnly.admin.revokeInvite.handler(({ context, input }) => {
    deleteInvite(context.db, input.id);
    return {};
  }),

  listKeys: adminOnly.admin.listKeys.handler(({ context }) => ({
    igdb: context.keys.status("igdb"),
    steam: context.keys.status("steam"),
    psn: context.keys.status("psn"),
    psnToken: psnTokenState(context.keys, context.now()),
    xbox: context.keys.xboxState(context.now()),
  })),

  setIgdbKeys: adminOnly.admin.setIgdbKeys.handler(async ({ context, input, errors }) => {
    if (context.keys.isInEnvironment("igdb")) throw errors.KEY_IN_ENVIRONMENT();
    const check = await checkIgdbKeys(input, context.fetch);
    const saved = saveAfterCheck(check, () => {
      context.keys.saveIgdb(input.clientId, input.clientSecret);
    });
    if (!saved) throw errors.INVALID_KEY();
    return saved;
  }),

  setSteamKey: adminOnly.admin.setSteamKey.handler(async ({ context, input, errors }) => {
    if (context.keys.isInEnvironment("steam")) throw errors.KEY_IN_ENVIRONMENT();
    const check = await checkSteamKey(input.apiKey, context.fetch);
    const saved = saveAfterCheck(check, () => {
      context.keys.saveSteam(input.apiKey);
    });
    if (!saved) throw errors.INVALID_KEY();
    return saved;
  }),

  setPsnToken: adminOnly.admin.setPsnToken.handler(async ({ context, input, errors }) => {
    if (context.keys.isInEnvironment("psn")) throw errors.KEY_IN_ENVIRONMENT();
    const check = await context.connections.checkPsnToken(input.npsso);
    const saved = saveAfterCheck(check, () => {
      context.keys.savePsn(input.npsso);
      context.connections.resumePsn();
    });
    if (!saved) throw errors.INVALID_KEY();
    return saved;
  }),

  xboxSignIn: adminOnly.admin.xboxSignIn.handler(async ({ context, errors }) => {
    const state = await context.connections.xboxSignIn.start();
    if (state === "unreachable") throw errors.XBOX_UNREACHABLE();
    return state;
  }),

  xboxSignInCancel: adminOnly.admin.xboxSignInCancel.handler(({ context }) =>
    context.connections.xboxSignIn.cancel(),
  ),

  /** Only once the token is close to its end: until then there is nothing to say. */
  notices: adminOnly.admin.notices.handler(({ context }) => {
    const now = context.now();
    const token = context.keys.psnToken(now);
    const due = token !== undefined && (token.refused || isNpssoRunningOut(token.savedAt, now));
    return {
      psnToken: due ? psnTokenState(context.keys, now) : null,
      xboxSignIn: context.keys.xboxRefusal() ?? null,
    };
  }),

  deleteKey: adminOnly.admin.deleteKey.handler(({ context, input, errors }) => {
    if (context.keys.isInEnvironment(input.provider)) throw errors.KEY_IN_ENVIRONMENT();
    context.keys.remove(input.provider);
    return {};
  }),

  finishSetup: adminOnly.admin.finishSetup.handler(({ context }) => {
    context.keys.finishSetup(new Date());
    return {};
  }),

  jobs: adminJobsRouter,
  backups: adminBackupsRouter,
};
