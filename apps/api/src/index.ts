import process from "node:process";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { parsePort } from "./config.js";

const port = parsePort(process.env.PORT);

serve({ fetch: createApp().fetch, hostname: "0.0.0.0", port }, (info) => {
  console.log(`Listening on port ${String(info.port)}`);
});
