import { contract } from "@mainquest/contracts";
import { implement } from "@orpc/server";

const os = implement(contract.system);

export const systemRouter = os.router({
  ping: os.ping.handler(({ input }) => ({
    message: input.message,
    at: new Date().toISOString(),
  })),
});
