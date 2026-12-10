import { randomUUIDv7 } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { job, user } from "./schema.js";

export type JobRow = typeof job.$inferSelect;
export type JobStatus = JobRow["status"];

export interface NewJob {
  type: string;
  payload: unknown;
  userId: string | null;
  maxAttempts: number;
  runAt: Date;
  dedupeKey: string | null;
}

const PENDING: JobStatus[] = ["queued", "running"];

/**
 * Adds a job, or returns the ID of the pending one holding the same dedupe key, so that
 * pressing a button twice or restarting the server never queues the same work twice. Asking
 * for it sooner brings the waiting one forward: a retry pausing after a failure then runs now.
 */
export function insertJob(
  db: Db,
  values: NewJob,
  now: Date,
  /** Leaves a retry pausing after a failure where it is: only untried work moves forward. */
  keepRetryPause = false,
): string {
  return db.transaction((tx) => {
    if (values.dedupeKey !== null) {
      const existing = tx
        .select({ id: job.id })
        .from(job)
        .where(and(eq(job.dedupeKey, values.dedupeKey), inArray(job.status, PENDING)))
        .get();
      if (existing) {
        tx.update(job)
          .set({ runAt: values.runAt })
          .where(
            and(
              eq(job.id, existing.id),
              eq(job.status, "queued"),
              gt(job.runAt, values.runAt),
              keepRetryPause ? eq(job.attempts, 0) : undefined,
            ),
          )
          .run();
        return existing.id;
      }
    }
    const id = randomUUIDv7();
    tx.insert(job)
      .values({ ...values, id, status: "queued", attempts: 0, createdAt: now })
      .run();
    return id;
  });
}

/**
 * Takes the earliest job that is due and leases it. One transaction, so two takers could
 * never both get it, even though today there is only one.
 */
export function claimNextJob(db: Db, now: Date, leaseUntil: Date): JobRow | undefined {
  return db.transaction((tx) => {
    const next = tx
      .select({ id: job.id })
      .from(job)
      .where(and(eq(job.status, "queued"), lte(job.runAt, now)))
      .orderBy(asc(job.runAt), asc(job.id))
      .limit(1)
      .get();
    if (!next) return undefined;
    const [claimed] = tx
      .update(job)
      .set({ status: "running", attempts: sql`${job.attempts} + 1`, lockedUntil: leaseUntil })
      .where(eq(job.id, next.id))
      .returning()
      .all();
    return claimed;
  });
}

export function extendJobLease(db: Db, id: string, leaseUntil: Date): void {
  db.update(job)
    .set({ lockedUntil: leaseUntil })
    .where(and(eq(job.id, id), eq(job.status, "running")))
    .run();
}

export function completeJob(db: Db, id: string, now: Date): void {
  db.update(job)
    .set({ status: "done", lockedUntil: null, finishedAt: now })
    .where(eq(job.id, id))
    .run();
}

export function rescheduleJob(db: Db, id: string, runAt: Date, error: string | null): void {
  db.update(job)
    .set({ status: "queued", lockedUntil: null, runAt, lastError: error })
    .where(eq(job.id, id))
    .run();
}

/**
 * Puts a job back to run at `runAt`. A job that only waits for something outside, and did not
 * fail, gets its attempt back.
 */
export function deferJob(
  db: Db,
  id: string,
  runAt: Date,
  error: string | null,
  refundAttempt: boolean,
): void {
  db.update(job)
    .set({
      status: "queued",
      lockedUntil: null,
      runAt,
      lastError: error,
      ...(refundAttempt ? { attempts: sql`max(${job.attempts} - 1, 0)` } : {}),
    })
    .where(eq(job.id, id))
    .run();
}

export function failJob(db: Db, id: string, now: Date, error: string): void {
  db.update(job)
    .set({ status: "failed", lockedUntil: null, finishedAt: now, lastError: error })
    .where(eq(job.id, id))
    .run();
}

/**
 * Puts back jobs whose lease ran out: the process that held them is gone. They run again at
 * once, and the attempt they used stays counted, so a job that kills the server gives up.
 */
export function releaseExpiredJobs(db: Db, now: Date): number {
  return db
    .update(job)
    .set({ status: "queued", lockedUntil: null })
    .where(and(eq(job.status, "running"), lt(job.lockedUntil, now)))
    .run().changes;
}

export function countPendingJobs(db: Db): { queued: number; running: number } {
  const rows = db
    .select({ status: job.status, total: count() })
    .from(job)
    .where(inArray(job.status, PENDING))
    .groupBy(job.status)
    .all();
  const totalOf = (status: JobStatus) => rows.find((row) => row.status === status)?.total ?? 0;
  return { queued: totalOf("queued"), running: totalOf("running") };
}

export interface FailedJob {
  id: string;
  type: string;
  userName: string | null;
  failedAt: Date;
  error: string;
}

export function listFailedJobs(db: Db, since: Date, limit: number): FailedJob[] {
  return db
    .select({
      id: job.id,
      type: job.type,
      userName: user.name,
      failedAt: job.finishedAt,
      error: job.lastError,
    })
    .from(job)
    .leftJoin(user, eq(user.id, job.userId))
    .where(and(eq(job.status, "failed"), gte(job.finishedAt, since)))
    .orderBy(desc(job.finishedAt), desc(job.id))
    .limit(limit)
    .all()
    .map((row) => ({ ...row, failedAt: row.failedAt ?? since, error: row.error ?? "" }));
}

/**
 * Gives a failed job a fresh set of attempts. False when it is not failed (or not there).
 * If the same work was queued again meanwhile, the failed copy is dropped and the waiting
 * one brought forward instead: running both would only repeat the work.
 */
export function retryFailedJob(db: Db, id: string, now: Date): boolean {
  return db.transaction((tx) => {
    const failed = tx
      .select({ dedupeKey: job.dedupeKey })
      .from(job)
      .where(and(eq(job.id, id), eq(job.status, "failed")))
      .get();
    if (!failed) return false;
    const twin =
      failed.dedupeKey === null
        ? undefined
        : tx
            .select({ id: job.id, status: job.status })
            .from(job)
            .where(and(eq(job.dedupeKey, failed.dedupeKey), inArray(job.status, PENDING)))
            .get();
    if (twin) {
      tx.delete(job).where(eq(job.id, id)).run();
      if (twin.status === "queued") {
        tx.update(job)
          .set({ runAt: now })
          .where(and(eq(job.id, twin.id), gt(job.runAt, now)))
          .run();
      }
    } else {
      tx.update(job)
        .set({ status: "queued", attempts: 0, runAt: now, finishedAt: null })
        .where(eq(job.id, id))
        .run();
    }
    return true;
  });
}

export function deleteFinishedJobs(db: Db, doneBefore: Date, failedBefore: Date): number {
  return db
    .delete(job)
    .where(
      or(
        and(eq(job.status, "done"), lt(job.finishedAt, doneBefore)),
        and(eq(job.status, "failed"), lt(job.finishedAt, failedBefore)),
      ),
    )
    .run().changes;
}

/** The newest job of a kind, whatever its state: for work the admin asked for and watches. */
export function findLatestJob(db: Db, type: string): JobRow | undefined {
  return db
    .select()
    .from(job)
    .where(eq(job.type, type))
    .orderBy(desc(job.createdAt), desc(job.id))
    .limit(1)
    .get();
}
