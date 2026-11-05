import process from "node:process";
import { serve } from "@hono/node-server";
import { initDatabase } from "@mainquest/db";
import { createApp } from "./app.js";
import { parseDataDir, parsePort } from "./config.js";

const port = parsePort(process.env.PORT);

// Runs before the server starts listening, so a failed migration keeps it down.
initDatabase(parseDataDir(process.env.DATA_DIR));

serve({ fetch: createApp().fetch, hostname: "0.0.0.0", port }, (info) => {
  console.log(`Listening on port ${String(info.port)}`);
});
