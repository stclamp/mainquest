import { signedIn } from "../../orpc.js";

export const connectionsRouter = {
  list: signedIn.connections.list.handler(({ context }) =>
    context.connections.list(context.session.user.id),
  ),

  connect: signedIn.connections.connect.handler(({ context, input, errors }) => {
    const result = context.connections.connect(
      context.session.user.id,
      input.provider,
      input.profile,
      input.timeZone,
    );
    if (result === "invalid-profile") throw errors.INVALID_PROFILE();
    if (result === "no-key") throw errors.NO_KEY();
    if (result === "already-connected") throw errors.ALREADY_CONNECTED();
    return result;
  }),

  sync: signedIn.connections.sync.handler(({ context, input, errors }) => {
    const result = context.connections.requestSync(context.session.user.id, input.id);
    if (result === "not-found") throw errors.CONNECTION_NOT_FOUND();
    if (result === "no-key") throw errors.NO_KEY();
    if (result === "too-soon") throw errors.TOO_SOON();
    return result;
  }),

  disconnect: signedIn.connections.disconnect.handler(({ context, input, errors }) => {
    if (!context.connections.disconnect(context.session.user.id, input.id)) {
      throw errors.CONNECTION_NOT_FOUND();
    }
    return {};
  }),

  setTimeZone: signedIn.connections.setTimeZone.handler(({ context, input, errors }) => {
    if (!context.connections.setTimeZone(context.session.user.id, input.timeZone)) {
      throw errors.INVALID_TIME_ZONE();
    }
    return {};
  }),

  recentlyPlayed: signedIn.connections.recentlyPlayed.handler(({ context }) =>
    context.connections.recentlyPlayed(context.session.user.id),
  ),

  dismissRecent: signedIn.connections.dismissRecent.handler(({ context, input }) => {
    context.connections.dismissRecent(context.session.user.id, input.gameIds);
    return {};
  }),

  items: signedIn.connections.items.handler(({ context, input, errors }) => {
    const page = context.connections.items(context.session.user.id, input);
    if (page === "not-found") throw errors.CONNECTION_NOT_FOUND();
    if (page === "invalid-cursor") throw errors.INVALID_CURSOR();
    return page;
  }),

  bind: signedIn.connections.bind.handler(({ context, input, errors }) => {
    const result = context.connections.bind(context.session.user.id, input.itemId, input.gameId);
    if (result === "item-not-found") throw errors.ITEM_NOT_FOUND();
    if (result === "game-not-found") throw errors.GAME_NOT_FOUND();
    return {};
  }),

  hide: signedIn.connections.hide.handler(({ context, input, errors }) => {
    if (!context.connections.hide(context.session.user.id, input.itemId)) {
      throw errors.ITEM_NOT_FOUND();
    }
    return {};
  }),

  unhide: signedIn.connections.unhide.handler(({ context, input, errors }) => {
    if (!context.connections.unhide(context.session.user.id, input.itemId)) {
      throw errors.ITEM_NOT_FOUND();
    }
    return {};
  }),

  achievements: signedIn.connections.achievements.handler(({ context, input }) =>
    context.connections.achievements(context.session.user.id, input.gameId, input.language),
  ),
};
