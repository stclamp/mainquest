import { signedIn } from "../../orpc.js";

export const catalogRouter = {
  search: signedIn.catalog.search.handler(({ context, input }) =>
    context.catalog.search(input.q, input.limit, context.session.user.id),
  ),

  game: signedIn.catalog.game.handler(({ context, input, errors }) => {
    const game = context.catalog.game(input.gameId, context.session.user.id);
    if (game === undefined) throw errors.GAME_NOT_FOUND();
    return game;
  }),
};
