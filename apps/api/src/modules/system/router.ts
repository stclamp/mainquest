import { signedIn } from "../../orpc.js";

export const systemRouter = {
  ping: signedIn.system.ping.handler(({ input }) => ({
    message: input.message,
    at: new Date().toISOString(),
  })),
};
