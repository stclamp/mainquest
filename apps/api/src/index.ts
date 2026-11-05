import process from "node:process";
import { serve } from "@hono/node-server";
import { initDatabase } from "@mainquest/db";
import { createApp } from "./app.js";
import { parseDataDir, parsePort, parseWebDir } from "./config.js";

const SHUTDOWN_GRACE_MS = 5000;

const port = parsePort(process.env.PORT);

// Runs before the server starts listening, so a failed migration keeps it down.
initDatabase(parseDataDir(process.env.DATA_DIR));

const app = createApp({ webDir: parseWebDir(process.env.WEB_DIR) });

const server = serve({ fetch: app.fetch, hostname: "0.0.0.0", port }, (info) => {
  console.log(`Listening on port ${String(info.port)}`);
});

// As PID 1 in a container the process gets no default signal handling, so without
// this `docker stop` would wait out its timeout and then kill it. Closing waits for
// open connections, and a client that sent half a request may never finish, so the
// wait is capped below that timeout. Database writes are synchronous and cannot be
// cut in half by the exit.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(0);
    }, SHUTDOWN_GRACE_MS).unref();
  });
}
