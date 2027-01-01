import { oc } from "@orpc/contract";
import { z } from "zod";

/**
 * What each kind of background job carries. A payload is checked when the job is queued and
 * again when it runs, since the row may have been written by an older version of the server.
 */
export const jobPayloads = {
  "library.sync": z.object({ userId: z.string(), connectionId: z.string() }),
  "library.syncAll": z.object({}),
  "library.match": z.object({
    userId: z.string(),
    connectionId: z.string(),
    runId: z.string(),
    itemIds: z.array(z.string()).min(1),
    /** Where Epic Games keeps the offers of each item, by item: nothing else needs it later. */
    namespaces: z.record(z.string(), z.string()).optional(),
  }),
  "library.covers": z.object({ userId: z.string() }),
  "library.achievements": z.object({
    userId: z.string(),
    connectionId: z.string(),
    setId: z.string(),
  }),
  "xbox.signIn": z.object({}),
  "maintenance.cleanup": z.object({}),
  "maintenance.backup": z.object({}),
  "data.import": z.object({ userId: z.string(), importId: z.string() }),
};

export type JobType = keyof typeof jobPayloads;
export type JobPayload<T extends JobType> = z.infer<(typeof jobPayloads)[T]>;

export const jobTypeSchema = z.enum(Object.keys(jobPayloads) as [JobType, ...JobType[]]);

/** How many failed jobs the admin sees at most, newest first. */
export const FAILED_JOBS_LIMIT = 50;

const failedJob = z.object({
  id: z.string(),
  // A job left by a newer version of the server may have a type this one does not know.
  type: z.string(),
  userName: z.string().nullable(),
  failedAt: z.iso.datetime(),
  error: z.string(),
});
export type FailedJobItem = z.infer<typeof failedJob>;

export const adminJobsContract = {
  summary: oc.route({ method: "GET", path: "/admin/jobs" }).output(
    z.object({
      queued: z.number().int(),
      running: z.number().int(),
      failed: z.array(failedJob),
    }),
  ),
  retry: oc
    .route({ method: "POST", path: "/admin/jobs/retry" })
    .input(z.object({ id: z.string() }))
    .output(z.object({}))
    .errors({ NOT_FAILED: { status: 409 } }),
};
