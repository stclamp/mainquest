import { oc } from "@orpc/contract";
import { z } from "zod";

export const systemContract = {
  ping: oc
    .route({ method: "GET", path: "/system/ping" })
    .input(z.object({ message: z.string().min(1).max(100) }))
    .output(z.object({ message: z.string(), at: z.iso.datetime() })),
};
