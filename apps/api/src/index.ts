import process from "node:process";
import { serve } from "@hono/node-server";
import { initDatabase } from "@mainquest/db";
import { createServer } from "./app.js";
import { shutDown } from "./shutdown.js";
import {
  parseAppSecret,
  parseAppUrl,
  parseDataDir,
  parseEnvironmentKeys,
  parsePort,
  parseWebDir,
} from "./config.js";

const CONNECTIONS_GRACE_MS = 5000;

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

const { app, jobs } = createServer({ db, appSecret, appUrl, dataDir, webDir, environmentKeys });

const server = serve({ fetch: app.fetch, hostname: "0.0.0.0", port }, (info) => {
  console.log(`Listening on port ${String(info.port)}`);
});

jobs.start();

function closeConnections(): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
    setTimeout(resolve, CONNECTIONS_GRACE_MS).unref();
  });
}

// As PID 1 in a container the process gets no default signal handling, so without
// this `docker stop` would wait out its timeout and then kill it. Closing waits for
// open connections, and a client that sent half a request may never finish, so the
// wait is capped. The running job gets a little longer, still inside Docker's 10 s.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    void shutDown({ jobs, closeConnections, db }).then(() => {
      process.exit(0);
    });
  });
}
