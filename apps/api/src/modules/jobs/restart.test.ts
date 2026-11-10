import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDatabase, job } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJobQueue } from "./queue.js";

// A real process and a real SQLite file: the point is what survives the process dying.
const WORKER = fileURLToPath(new URL("testing/stuck-worker.ts", import.meta.url));
const LEASE_MS = 5 * 60_000;

let dir: string;
let child: ChildProcess | undefined;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "mainquest-restart-"));
});

afterEach(() => {
  child?.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

function startWorker(): Promise<ChildProcess> {
  const worker = spawn(process.execPath, ["--import", "tsx", WORKER], {
    env: { ...process.env, DATA_DIR: dir },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child = worker;
  return new Promise((resolve, reject) => {
    worker.stdout.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("started")) resolve(worker);
    });
    worker.once("exit", (code) => {
      reject(new Error(`Worker exited early with ${String(code)}`));
    });
  });
}

function exited(worker: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    worker.once("exit", (code) => {
      resolve(code);
    });
  });
}

describe("a server that dies mid-job", () => {
  it("runs the job again once the lease runs out, counting one more attempt", async () => {
    const worker = await startWorker();
    worker.kill("SIGKILL");
    await exited(worker);

    const db = initDatabase(dir);
    try {
      // Restarted at once, while the dead process's lease still holds.
      let clock = new Date();
      const jobs = createJobQueue({ db, now: () => clock });
      let attempt = 0;
      jobs.register("maintenance.cleanup", (_payload, context) => {
        attempt = context.attempt;
        return Promise.resolve();
      });

      jobs.recover();
      expect(await jobs.runNext()).toBe(false);
      clock = new Date(clock.getTime() + LEASE_MS + 1000);
      expect(await jobs.runNext()).toBe(true);

      expect(attempt).toBe(2);
      expect(db.select().from(job).all()).toEqual([
        expect.objectContaining({ status: "done", attempts: 2 }),
      ]);
    } finally {
      db.$client.close();
    }
  }, 15_000);

  it("stops within 11 s on SIGTERM, leaving an intact database", async () => {
    const worker = await startWorker();
    const before = performance.now();
    worker.kill("SIGTERM");
    const code = await exited(worker);

    expect(code).toBe(0);
    expect(performance.now() - before).toBeLessThan(11_000);
    const db = initDatabase(dir);
    try {
      expect(db.$client.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(db.select().from(job).get()?.status).toBe("running");
    } finally {
      db.$client.close();
    }
  }, 20_000);
});
