import { signedIn } from "../../orpc.js";

export const statsRouter = {
  overview: signedIn.stats.overview.handler(({ context }) =>
    context.stats.overview(context.session.user.id),
  ),
};
