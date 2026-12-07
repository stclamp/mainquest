import { signedIn } from "../../orpc.js";

export const statsRouter = {
  overview: signedIn.stats.overview.handler(({ context }) =>
    context.stats.overview(context.session.user.id),
  ),
  year: signedIn.stats.year.handler(({ context, input }) =>
    context.stats.year(context.session.user.id, input.year),
  ),
};
