import { adminOnly, signedIn } from "../../orpc.js";

export const dataRouter = {
  importStatus: signedIn.data.importStatus.handler(({ context }) => ({
    import: context.data.importer.status(context.session.user.id),
  })),
};

export const adminBackupsRouter = {
  list: adminOnly.admin.backups.list.handler(({ context }) => context.data.backups.list()),

  create: adminOnly.admin.backups.create.handler(({ context, errors }) => {
    if (!context.data.backups.request()) throw errors.BACKUP_RUNNING();
    return {};
  }),
};
