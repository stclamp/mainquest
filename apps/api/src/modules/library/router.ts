import { signedIn } from "../../orpc.js";

export const libraryRouter = {
  list: signedIn.library.list.handler(({ context, input, errors }) => {
    const page = context.library.list(context.session.user.id, input);
    if (page === undefined) throw errors.INVALID_CURSOR();
    return page;
  }),

  counts: signedIn.library.counts.handler(({ context }) =>
    context.library.counts(context.session.user.id),
  ),

  spotlight: signedIn.library.spotlight.handler(({ context }) =>
    context.library.spotlight(context.session.user.id),
  ),

  view: signedIn.library.view.handler(({ context }) =>
    context.library.view(context.session.user.id),
  ),

  setView: signedIn.library.setView.handler(({ context, input }) =>
    context.library.setView(context.session.user.id, input),
  ),

  entry: signedIn.library.entry.handler(({ context, input }) =>
    context.library.entry(context.session.user.id, input.gameId),
  ),

  set: signedIn.library.set.handler(({ context, input, errors }) => {
    const { gameId, ...change } = input;
    const entry = context.library.set(context.session.user.id, gameId, change);
    if (entry === "game-not-found") throw errors.GAME_NOT_FOUND();
    if (entry === "nothing-to-change") throw errors.NOTHING_TO_CHANGE();
    return entry;
  }),

  setNote: signedIn.library.setNote.handler(({ context, input, errors }) => {
    const updatedAt = context.library.setNote(context.session.user.id, input.gameId, input.note);
    if (updatedAt === undefined) throw errors.ENTRY_NOT_FOUND();
    return { updatedAt };
  }),

  remove: signedIn.library.remove.handler(({ context, input, errors }) => {
    if (!context.library.remove(context.session.user.id, input.gameId)) {
      throw errors.ENTRY_NOT_FOUND();
    }
    return {};
  }),

  bulkSetStatus: signedIn.library.bulkSetStatus.handler(({ context, input }) => ({
    changed: context.library.bulkSetStatus(context.session.user.id, input.selection, input.status),
  })),

  bulkRemove: signedIn.library.bulkRemove.handler(({ context, input }) => ({
    removed: context.library.bulkRemove(context.session.user.id, input.selection),
  })),
};
