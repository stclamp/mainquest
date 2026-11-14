import { signedIn } from "../../orpc.js";

export const diaryRouter = {
  feed: signedIn.diary.feed.handler(({ context, input }) =>
    context.diary.feed(context.session.user.id, input),
  ),

  range: signedIn.diary.range.handler(({ context, input }) =>
    context.diary.range(context.session.user.id, input),
  ),

  strip: signedIn.diary.strip.handler(({ context, input }) =>
    context.diary.strip(context.session.user.id, input),
  ),

  options: signedIn.diary.options.handler(({ context, input, errors }) => {
    const options = context.diary.options(context.session.user.id, input.gameId);
    if (options === undefined) throw errors.ENTRY_NOT_FOUND();
    return options;
  }),

  add: signedIn.diary.add.handler(({ context, input, errors }) => {
    const { gameId, ...fields } = input;
    const note = context.diary.addNote(context.session.user.id, gameId, fields);
    if (note === "not-found") throw errors.ENTRY_NOT_FOUND();
    if (note === "date-in-future") throw errors.DATE_IN_FUTURE();
    return note;
  }),

  update: signedIn.diary.update.handler(({ context, input, errors }) => {
    const { id, ...fields } = input;
    const note = context.diary.updateNote(context.session.user.id, id, fields);
    if (note === "not-found") throw errors.NOT_FOUND();
    if (note === "date-in-future") throw errors.DATE_IN_FUTURE();
    return note;
  }),

  remove: signedIn.diary.remove.handler(({ context, input, errors }) => {
    if (!context.diary.removeNote(context.session.user.id, input.id)) throw errors.NOT_FOUND();
    return {};
  }),
};

export const playthroughRouter = {
  list: signedIn.playthrough.list.handler(
    ({ context, input }) => context.diary.playthroughs(context.session.user.id, input.gameId) ?? [],
  ),

  add: signedIn.playthrough.add.handler(({ context, input, errors }) => {
    const { gameId, ...fields } = input;
    const playthrough = context.diary.addPlaythrough(context.session.user.id, gameId, fields);
    if (playthrough === "not-found") throw errors.ENTRY_NOT_FOUND();
    if (playthrough === "date-in-future") throw errors.DATE_IN_FUTURE();
    return playthrough;
  }),

  update: signedIn.playthrough.update.handler(({ context, input, errors }) => {
    const { id, ...fields } = input;
    const playthrough = context.diary.updatePlaythrough(context.session.user.id, id, fields);
    if (playthrough === "not-found") throw errors.NOT_FOUND();
    if (playthrough === "date-in-future") throw errors.DATE_IN_FUTURE();
    return playthrough;
  }),

  remove: signedIn.playthrough.remove.handler(({ context, input, errors }) => {
    if (!context.diary.removePlaythrough(context.session.user.id, input.id)) {
      throw errors.NOT_FOUND();
    }
    return {};
  }),
};
