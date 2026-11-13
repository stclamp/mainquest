import { signedIn } from "../../orpc.js";

export const catalogRouter = {
  search: signedIn.catalog.search.handler(({ context, input }) =>
    context.catalog.search(input.q, input.limit, context.session.user.id),
  ),

  game: signedIn.catalog.game.handler(async ({ context, input, errors }) => {
    const game = await context.catalog.game(input.gameId, input.language);
    if (game === undefined) throw errors.GAME_NOT_FOUND();
    return game;
  }),
};
