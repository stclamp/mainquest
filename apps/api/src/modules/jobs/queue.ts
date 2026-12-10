import { jobPayloads } from "@mainquest/contracts";
import type { JobPayload, JobType } from "@mainquest/contracts";
import {
  claimNextJob,
  completeJob,
  deferJob,
  extendJobLease,
  failJob,
  insertJob,
  releaseExpiredJobs,
  rescheduleJob,
  retryFailedJob,
} from "@mainquest/db";
import type { Db, JobRow } from "@mainquest/db";
import { nextDailyRun, retryDelayMs } from "@mainquest/domain";
import type { TimeOfDay } from "@mainquest/domain";

/** Thrown by a job when trying again cannot help, such as a private profile or a rejected key. */
export class PermanentJobError extends Error {
  override name = "PermanentJobError";
}

/**
 * Thrown by a job that should run again at a given time: a service asked to wait, or the job
 * waits for someone. One that `failed` uses up an attempt; one that only waits keeps it.
 */
export class DeferJobError extends Error {
  override name = "DeferJobError";
  constructor(
    public readonly runAt: Date,
    public readonly failed: boolean,
    message = "Deferred",
  ) {
    super(message);
  }
}

export interface JobContext {
  id: string;
  /** 1 on the first run. */
  attempt: number;
  /** After a failure on this attempt the job is given up. */
  maxAttempts: number;
  /** Fires when the server is shutting down; the job should stop at the next safe point. */
  signal: AbortSignal;
}

export type JobHandler<T extends JobType> = (
  payload: JobPayload<T>,
  job: JobContext,
) => Promise<void>;

export interface EnqueueOptions {
  runAt?: Date;
  /** While a job with this key waits or runs, queueing another returns the first one's ID. */
  dedupeKey?: string;
  maxAttempts?: number;
  /** Whose work this is; the job goes when the person is deleted. */
  userId?: string;
  /** A sooner `runAt` moves a waiting job forward, but not one pausing after a failure. */
  keepRetryPause?: boolean;
}

export interface JobQueue {
  enqueue<T extends JobType>(type: T, payload: JobPayload<T>, options?: EnqueueOptions): string;
  register<T extends JobType>(type: T, handler: JobHandler<T>): void;
  /** Keeps one job of `type` queued for the next `time` on the server's clock. */
  daily<T extends JobType>(type: T, payload: JobPayload<T>, time: TimeOfDay): void;
  start(): void;
  /** Takes no new jobs and waits for the current one, but no longer than the grace period. */
  stop(): Promise<void>;
}

export interface JobQueueOptions {
  db: Db;
  now?: () => Date;
  /** Key values that must never reach the database or the log. */
  secrets?: () => string[];
  log?: (message: string) => void;
  /** How long `stop` waits for the running job. */
  stopGraceMs?: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60_000;
const LEASE_RENEW_MS = 60_000;
const IDLE_POLL_MS = 1000;
// Below Docker's 10 s stop timeout, so the database is closed by us and not by a kill.
const STOP_GRACE_MS = 8000;
const ERROR_MAX_LENGTH = 4000;
const REDACTED = "[redacted]";

// Provider URLs carry keys and tokens in the query string, and errors often quote the URL.
const SECRET_PARAMETERS = /\b(key|api_key|access_token|client_secret|token)=[^&\s"']+/giu;
// The characters a bearer token may hold, so that the quote or bracket around it survives.
const BEARER_TOKEN = /\bBearer\s+[\w.~+/=-]+/giu;

export const scheduleKey = (type: JobType) => `schedule:${type}`;

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

export function createJobQueue({
  db,
  now = () => new Date(),
  secrets = () => [],
  log = (message) => {
    console.error(message);
  },
  stopGraceMs = STOP_GRACE_MS,
}: JobQueueOptions) {
  const handlers = new Map<string, JobHandler<never>>();
  const schedules = new Map<JobType, { payload: unknown; time: TimeOfDay }>();
  let running = false;
  // Read through a function: the flag changes while `work` awaits, which narrowing cannot see.
  const isRunning = () => running;
  let loop: Promise<void> | undefined;
  // Replaced on each wait, so that a new job or `stop` cuts the idle wait short.
  let wake = new AbortController();
  // Aborted by `stop`, and seen by every job as its signal.
  let shutdown = new AbortController();

  function clean(error: unknown): string {
    let text = error instanceof Error ? error.message : String(error);
    for (const secret of secrets()) text = text.replaceAll(secret, REDACTED);
    text = text.replace(SECRET_PARAMETERS, `$1=${REDACTED}`);
    text = text.replace(BEARER_TOKEN, `Bearer ${REDACTED}`);
    return text.length > ERROR_MAX_LENGTH ? `${text.slice(0, ERROR_MAX_LENGTH)}…` : text;
  }

  function enqueue<T extends JobType>(
    type: T,
    payload: JobPayload<T>,
    options: EnqueueOptions = {},
  ): string {
    const id = insertJob(
      db,
      {
        type,
        payload: jobPayloads[type].parse(payload),
        userId: options.userId ?? null,
        maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
        runAt: options.runAt ?? now(),
        dedupeKey: options.dedupeKey ?? null,
      },
      now(),
      options.keepRetryPause ?? false,
    );
    wake.abort();
    return id;
  }

  function queueNextRun(type: JobType): void {
    const schedule = schedules.get(type);
    if (!schedule) return;
    enqueue(type, schedule.payload as JobPayload<typeof type>, {
      runAt: nextDailyRun(now(), schedule.time),
      dedupeKey: scheduleKey(type),
    });
  }

  function settle(row: JobRow, error: unknown): void {
    const message = clean(error);
    if (error instanceof DeferJobError && (!error.failed || row.attempts < row.maxAttempts)) {
      deferJob(db, row.id, error.runAt, error.failed ? message : row.lastError, !error.failed);
      if (error.failed) log(`Job ${row.type} ${row.id} put off: ${message}`);
      return;
    }
    const permanent = error instanceof PermanentJobError;
    if (permanent || row.attempts >= row.maxAttempts) {
      failJob(db, row.id, now(), message);
      log(`Job ${row.type} ${row.id} failed for good: ${message}`);
    } else {
      rescheduleJob(db, row.id, new Date(now().getTime() + retryDelayMs(row.attempts)), message);
      log(`Job ${row.type} ${row.id} failed, attempt ${String(row.attempts)}: ${message}`);
    }
  }

  async function execute(row: JobRow): Promise<void> {
    const handler = handlers.get(row.type);
    const schema = (jobPayloads as Record<string, (typeof jobPayloads)[JobType] | undefined>)[
      row.type
    ];
    if (!handler || !schema) {
      settle(row, new PermanentJobError(`No handler for job type ${row.type}`));
      return;
    }
    const payload = schema.safeParse(row.payload);
    if (!payload.success) {
      settle(row, new PermanentJobError(`Invalid payload: ${payload.error.message}`));
      return;
    }

    // A long job keeps its lease, so that a restart only takes back the jobs of a dead process.
    const renew = setInterval(() => {
      extendJobLease(db, row.id, new Date(now().getTime() + LEASE_MS));
    }, LEASE_RENEW_MS);
    try {
      await handler(payload.data as never, {
        id: row.id,
        attempt: row.attempts,
        maxAttempts: row.maxAttempts,
        signal: shutdown.signal,
      });
      completeJob(db, row.id, now());
    } catch (error) {
      if (shutdown.signal.aborted) {
        // Cut short by the shutdown, not broken: it runs again first thing after the restart.
        rescheduleJob(db, row.id, now(), row.lastError);
        return;
      }
      settle(row, error);
    } finally {
      clearInterval(renew);
    }
    // Done or given up, the next day's run is due either way.
    if (row.dedupeKey === scheduleKey(row.type as JobType)) queueNextRun(row.type as JobType);
  }

  /** Runs the next due job, if any. Exposed for tests, which drive the clock themselves. */
  async function runNext(): Promise<boolean> {
    const time = now();
    // Checked on every turn, not only at start: a restart within the lease of a job the dead
    // process held would otherwise leave that job running until the next restart.
    releaseExpiredJobs(db, time);
    const row = claimNextJob(db, time, new Date(time.getTime() + LEASE_MS));
    if (!row) return false;
    await execute(row);
    return true;
  }

  async function work(): Promise<void> {
    while (isRunning()) {
      let didWork = false;
      try {
        didWork = await runNext();
      } catch (error) {
        // The database itself failed; waiting a moment beats spinning on it.
        log(`Job queue error: ${clean(error)}`);
      }
      if (!didWork && isRunning()) {
        wake = new AbortController();
        await delay(IDLE_POLL_MS, wake.signal);
      }
    }
  }

  /** Queues the daily runs that are missing. */
  function recover(): void {
    for (const type of schedules.keys()) queueNextRun(type);
  }

  return {
    enqueue,
    runNext,
    recover,

    /** Gives a failed job a fresh set of attempts. False when it is not failed. */
    retry(id: string): boolean {
      const retried = retryFailedJob(db, id, now());
      if (retried) wake.abort();
      return retried;
    },

    register<T extends JobType>(type: T, handler: JobHandler<T>): void {
      handlers.set(type, handler);
    },

    daily<T extends JobType>(type: T, payload: JobPayload<T>, time: TimeOfDay): void {
      schedules.set(type, { payload, time });
    },

    start(): void {
      if (running) return;
      running = true;
      shutdown = new AbortController();
      recover();
      loop = work();
    },

    async stop(): Promise<void> {
      if (!running) return;
      running = false;
      shutdown.abort();
      wake.abort();
      let timer: NodeJS.Timeout | undefined;
      const grace = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, stopGraceMs);
      });
      await Promise.race([loop, grace]);
      clearTimeout(timer);
    },
  } satisfies JobQueue & Record<string, unknown>;
}

export type Jobs = ReturnType<typeof createJobQueue>;
