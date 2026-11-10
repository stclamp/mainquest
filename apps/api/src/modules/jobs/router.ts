import { FAILED_JOBS_LIMIT } from "@mainquest/contracts";
import { countPendingJobs, listFailedJobs } from "@mainquest/db";
import { adminOnly } from "../../orpc.js";

const FAILED_WINDOW_MS = 7 * 24 * 60 * 60_000;

export const adminJobsRouter = {
  summary: adminOnly.admin.jobs.summary.handler(({ context }) => {
    const since = new Date(Date.now() - FAILED_WINDOW_MS);
    return {
      ...countPendingJobs(context.db),
      failed: listFailedJobs(context.db, since, FAILED_JOBS_LIMIT).map((row) => ({
        ...row,
        failedAt: row.failedAt.toISOString(),
      })),
    };
  }),

  retry: adminOnly.admin.jobs.retry.handler(({ context, input, errors }) => {
    if (!context.jobs.retry(input.id)) throw errors.NOT_FAILED();
    return {};
  }),
};
