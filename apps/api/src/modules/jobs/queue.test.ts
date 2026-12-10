import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initDatabase, job } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJobs } from "./index.js";
import { createJobQueue, DeferJobError, PermanentJobError, scheduleKey } from "./queue.js";
import type { JobQueueOptions } from "./queue.js";

let dir: string;
let db: Db;
let clock: Date;
const now = () => clock;
const log = vi.fn<(message: string) => void>();

const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const rows = () => db.select().from(job).all();
const row = (id: string) => db.select().from(job).where(eq(job.id, id)).get();

function queue(options: Partial<JobQueueOptions> = {}) {
  return createJobQueue({ db, now, log, ...options });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "mainquest-jobs-"));
  db = initDatabase(dir);
  clock = new Date("2026-11-10T12:00:00Z");
  log.mockReset();
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("running jobs", () => {
  it("runs a queued job and marks it done", async () => {
    const jobs = queue();
    const handler = vi.fn(() => Promise.resolve());
    jobs.register("maintenance.cleanup", handler);

    const id = jobs.enqueue("maintenance.cleanup", {});
    expect(await jobs.runNext()).toBe(true);

    expect(handler).toHaveBeenCalledWith({}, expect.objectContaining({ id, attempt: 1 }));
    expect(row(id)).toMatchObject({ status: "done", attempts: 1, finishedAt: clock });
    expect(await jobs.runNext()).toBe(false);
  });

  it("waits for run_at before running a job", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () => Promise.resolve());
    jobs.enqueue("maintenance.cleanup", {}, { runAt: new Date(clock.getTime() + 60_000) });

    expect(await jobs.runNext()).toBe(false);
    advance(60_000);
    expect(await jobs.runNext()).toBe(true);
  });

  it("refuses a payload that does not match the type", () => {
    const jobs = queue();

    expect(() => jobs.enqueue("maintenance.cleanup", "nope" as never)).toThrow();
    expect(rows()).toHaveLength(0);
  });

  it("fails a job of a type this server does not know", async () => {
    const jobs = queue();
    const id = jobs.enqueue("maintenance.cleanup", {});
    db.update(job).set({ type: "removed.type" }).where(eq(job.id, id)).run();

    await jobs.runNext();

    expect(row(id)).toMatchObject({ status: "failed", attempts: 1 });
    expect(row(id)?.lastError).toContain("removed.type");
  });
});

describe("retries", () => {
  it("retries after 30 s, 2 min, 8 min and 32 min, then fails with the error", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () => Promise.reject(new Error("Steam did not answer")));
    const id = jobs.enqueue("maintenance.cleanup", {});

    const waits: number[] = [];
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await jobs.runNext();
      const after = row(id);
      expect(after).toMatchObject({ status: "queued", attempts: attempt });
      const wait = (after?.runAt.getTime() ?? 0) - clock.getTime();
      waits.push(wait);
      advance(wait - 1);
      expect(await jobs.runNext()).toBe(false);
      advance(1);
    }
    await jobs.runNext();

    expect(waits).toEqual([30_000, 120_000, 480_000, 1_920_000]);
    expect(row(id)).toMatchObject({
      status: "failed",
      attempts: 5,
      lastError: "Steam did not answer",
      finishedAt: clock,
    });
  });

  it("fails at once on an error that retrying cannot fix", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () =>
      Promise.reject(new PermanentJobError("Profile is private")),
    );
    const id = jobs.enqueue("maintenance.cleanup", {});

    await jobs.runNext();

    expect(row(id)).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "Profile is private",
    });
  });

  it("puts a waiting job off without using up its attempts", async () => {
    const jobs = queue();
    let runs = 0;
    jobs.register("maintenance.cleanup", () => {
      runs += 1;
      return runs < 10
        ? Promise.reject(new DeferJobError(new Date(clock.getTime() + 5000), false))
        : Promise.resolve();
    });
    const id = jobs.enqueue("maintenance.cleanup", {});

    for (let turn = 0; turn < 10; turn += 1) {
      expect(await jobs.runNext()).toBe(true);
      expect(await jobs.runNext()).toBe(false);
      advance(5000);
    }

    expect(runs).toBe(10);
    expect(row(id)).toMatchObject({ status: "done", attempts: 1 });
  });

  it("puts a job off for as long as the service asked, counting the attempt", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () =>
      Promise.reject(new DeferJobError(new Date(clock.getTime() + 30_000), true, "slow down")),
    );
    const id = jobs.enqueue("maintenance.cleanup", {}, { maxAttempts: 2 });

    await jobs.runNext();
    expect(row(id)).toMatchObject({
      status: "queued",
      attempts: 1,
      runAt: new Date(clock.getTime() + 30_000),
      lastError: "slow down",
    });
    advance(30_000);
    await jobs.runNext();
    expect(row(id)).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("gives a retried job a fresh set of attempts", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () => Promise.reject(new PermanentJobError("no")));
    const id = jobs.enqueue("maintenance.cleanup", {});
    await jobs.runNext();

    expect(jobs.retry(id)).toBe(true);
    expect(row(id)).toMatchObject({
      status: "queued",
      attempts: 0,
      runAt: clock,
      finishedAt: null,
    });
    expect(jobs.retry(id)).toBe(false);
  });

  it("drops a retried copy when the same work is queued again, and runs that one now", () => {
    const jobs = queue();
    const failed = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "same" });
    db.update(job).set({ status: "failed", finishedAt: clock }).where(eq(job.id, failed)).run();
    const later = new Date(clock.getTime() + 3_600_000);
    const twin = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "same", runAt: later });

    expect(jobs.retry(failed)).toBe(true);
    expect(row(failed)).toBeUndefined();
    expect(row(twin)).toMatchObject({ status: "queued", runAt: clock });
  });
});

describe("dedupe keys", () => {
  it("returns the waiting job instead of adding a second one", () => {
    const jobs = queue();
    const first = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "sync:a" });
    const second = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "sync:a" });

    expect(second).toBe(first);
    expect(rows()).toHaveLength(1);
  });

  it("allows the same key again once the job is finished", async () => {
    const jobs = queue();
    jobs.register("maintenance.cleanup", () => Promise.resolve());
    const first = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "sync:a" });
    await jobs.runNext();

    expect(jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: "sync:a" })).not.toBe(first);
  });
});

describe("restarts", () => {
  it("puts back a job whose lease ran out, keeping the attempt it used", async () => {
    const jobs = queue();
    const id = jobs.enqueue("maintenance.cleanup", {});
    // What a process killed mid-job leaves behind.
    db.update(job)
      .set({ status: "running", attempts: 1, lockedUntil: new Date(clock.getTime() + 300_000) })
      .where(eq(job.id, id))
      .run();

    const restarted = queue();
    const handler = vi.fn(() => Promise.resolve());
    restarted.register("maintenance.cleanup", handler);
    restarted.recover();
    expect(await restarted.runNext()).toBe(false);
    expect(row(id)?.status).toBe("running");

    // No restart in between: the running server notices the lease running out by itself.
    advance(300_001);
    expect(await restarted.runNext()).toBe(true);

    expect(handler).toHaveBeenCalledWith({}, expect.objectContaining({ attempt: 2 }));
    expect(row(id)).toMatchObject({ status: "done", attempts: 2 });
  });

  it("keeps one daily job after two restarts in a row", () => {
    for (let restart = 0; restart < 2; restart += 1) createJobs({ db, now, log }).recover();

    expect(rows()).toEqual([
      expect.objectContaining({
        type: "maintenance.cleanup",
        status: "queued",
        dedupeKey: scheduleKey("maintenance.cleanup"),
      }),
    ]);
  });

  it("keeps a failed daily run's retry where it is, not at tomorrow's time", async () => {
    clock = new Date(2026, 10, 10, 4, 0);
    const jobs = createJobs({ db, now, log });
    jobs.register("maintenance.cleanup", () => Promise.reject(new Error("disk busy")));
    jobs.recover();
    clock = new Date(2026, 10, 10, 4, 30);
    await jobs.runNext();

    const retry = rows().find((item) => item.status === "queued");
    expect(retry?.runAt).toEqual(new Date(2026, 10, 10, 4, 30, 30));
  });

  it("queues tomorrow's daily run after today's one", async () => {
    clock = new Date(2026, 10, 10, 4, 0);
    const jobs = createJobs({ db, now, log });
    jobs.recover();
    expect(rows()[0]?.runAt).toEqual(new Date(2026, 10, 10, 4, 30));

    clock = new Date(2026, 10, 10, 4, 30);
    await jobs.runNext();

    const queued = rows().filter((item) => item.status === "queued");
    expect(queued.map((item) => item.runAt)).toEqual([new Date(2026, 10, 11, 4, 30)]);
  });
});

describe("stopping", () => {
  it("hands a job cut short by the shutdown back to the queue", async () => {
    const jobs = queue();
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    jobs.register("maintenance.cleanup", (_payload, { signal }) => {
      started();
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    });
    const id = jobs.enqueue("maintenance.cleanup", {});

    jobs.start();
    await running;
    await jobs.stop();

    expect(row(id)).toMatchObject({ status: "queued", attempts: 1, runAt: clock, lastError: null });
  });

  it("stops waiting for a job that ignores the shutdown after the grace period", async () => {
    const jobs = queue({ stopGraceMs: 50 });
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    jobs.register("maintenance.cleanup", () => {
      started();
      return new Promise(() => undefined);
    });
    const id = jobs.enqueue("maintenance.cleanup", {});

    jobs.start();
    await running;
    const before = performance.now();
    await jobs.stop();

    expect(performance.now() - before).toBeLessThan(1000);
    expect(row(id)?.status).toBe("running");
  });
});

describe("secrets", () => {
  it("keeps keys out of the stored error and the log", async () => {
    const key = "0123456789ABCDEF0123456789ABCDEF";
    const jobs = queue({ secrets: () => [key] });
    jobs.register("maintenance.cleanup", () =>
      Promise.reject(
        new Error(
          `Steam said 403 for ${key} at https://api.steam.test/?key=other-key&id=1 (Bearer tok3n)`,
        ),
      ),
    );
    const id = jobs.enqueue("maintenance.cleanup", {});

    await jobs.runNext();

    const stored = row(id)?.lastError ?? "";
    expect(stored).toBe(
      "Steam said 403 for [redacted] at https://api.steam.test/?key=[redacted]&id=1 (Bearer [redacted])",
    );
    const logged = log.mock.calls.flat().join("\n");
    expect(logged).not.toContain(key);
    expect(logged).not.toContain("other-key");
    expect(logged).not.toContain("tok3n");
  });
});

describe("cleanup", () => {
  it("removes done jobs older than a day and failed ones older than 30 days", async () => {
    const jobs = createJobs({ db, now, log });
    const day = 24 * 60 * 60_000;
    const make = (status: "done" | "failed" | "queued", age: number) => {
      const id = jobs.enqueue("maintenance.cleanup", {}, { dedupeKey: `${status}-${String(age)}` });
      db.update(job)
        .set({
          status,
          finishedAt: new Date(clock.getTime() - age),
          runAt: new Date(clock.getTime() + day),
        })
        .where(eq(job.id, id))
        .run();
      return id;
    };
    const oldDone = make("done", day + 1);
    const freshDone = make("done", day - 1);
    const oldFailed = make("failed", 30 * day + 1);
    const freshFailed = make("failed", 29 * day);
    const waiting = make("queued", 60 * day);
    jobs.enqueue("maintenance.cleanup", {});

    await jobs.runNext();

    const left = new Set(rows().map((item) => item.id));
    expect(left.has(oldDone)).toBe(false);
    expect(left.has(oldFailed)).toBe(false);
    expect([freshDone, freshFailed, waiting].every((id) => left.has(id))).toBe(true);
  });
});
