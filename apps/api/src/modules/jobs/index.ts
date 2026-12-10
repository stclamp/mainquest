import { deleteFinishedJobs } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import { createJobQueue } from "./queue.js";
import type { JobQueueOptions } from "./queue.js";

const DAY_MS = 24 * 60 * 60_000;
// Finished work is only kept while someone could still be curious about it; failures
// stay longer, since the admin may only look once a week.
const KEEP_DONE_MS = DAY_MS;
const KEEP_FAILED_MS = 30 * DAY_MS;

// After the nightly sync, so that it clears the previous night's work and not tonight's.
const CLEANUP_TIME = { hour: 4, minute: 30 };

export function createJobs(options: JobQueueOptions & { db: Db }) {
  const now = options.now ?? (() => new Date());
  const jobs = createJobQueue(options);

  jobs.register("maintenance.cleanup", () => {
    const time = now().getTime();
    deleteFinishedJobs(options.db, new Date(time - KEEP_DONE_MS), new Date(time - KEEP_FAILED_MS));
    return Promise.resolve();
  });
  jobs.daily("maintenance.cleanup", {}, CLEANUP_TIME);

  return jobs;
}

export { DeferJobError, PermanentJobError } from "./queue.js";
export type { JobContext, JobQueue, Jobs } from "./queue.js";
