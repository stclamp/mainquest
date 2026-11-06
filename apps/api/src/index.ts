import process from "node:process";
import { serve } from "@hono/node-server";
import { initDatabase } from "@mainquest/db";
import { createApp } from "./app.js";
import {
  parseAppSecret,
  parseAppUrl,
  parseDataDir,
  parseEnvironmentKeys,
  parsePort,
  parseWebDir,
} from "./config.js";

const SHUTDOWN_GRACE_MS = 5000;

function readSettings() {
  try {
    return {
      port: parsePort(process.env.PORT),
      dataDir: parseDataDir(process.env.DATA_DIR),
      webDir: parseWebDir(process.env.WEB_DIR),
      appSecret: parseAppSecret(process.env.APP_SECRET),
      appUrl: parseAppUrl(process.env.APP_URL),
    };
  } catch (error) {
    // The person reading this log is setting up a server, a stack trace won't help them.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const { port, dataDir, webDir, appSecret, appUrl } = readSettings();

// Runs before the server starts listening, so a failed migration keeps it down.
const db = initDatabase(dataDir);

const environmentKeys = parseEnvironmentKeys(process.env);

const app = createApp({ db, appSecret, appUrl, dataDir, webDir, environmentKeys });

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
