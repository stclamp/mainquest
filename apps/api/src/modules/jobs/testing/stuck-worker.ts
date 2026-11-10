// Run as its own process by the restart tests: a server whose job never finishes.
import process from "node:process";
import { initDatabase } from "@mainquest/db";
import { shutDown } from "../../../shutdown.js";
import { createJobQueue } from "../queue.js";

const dataDir = process.env.DATA_DIR;
if (dataDir === undefined) throw new Error("DATA_DIR is required");

const db = initDatabase(dataDir);
const jobs = createJobQueue({ db });
jobs.register("maintenance.cleanup", () => {
  console.log("started");
  // Ignores the shutdown signal, like a job stuck on a request that never answers.
  return new Promise(() => undefined);
});
process.once("SIGTERM", () => {
  void shutDown({ jobs, closeConnections: () => Promise.resolve(), db }).then(() => {
    process.exit(0);
  });
});

jobs.enqueue("maintenance.cleanup", {});
jobs.start();
