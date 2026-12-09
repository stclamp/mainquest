import { createReadStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { BACKUPS_KEPT } from "@mainquest/contracts";
import type { BackupItem } from "@mainquest/contracts";
import { backupDatabase, backupDirOf, findLatestJob, listBackups } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import type { JobQueue } from "../jobs/index.js";

const JOB = "maintenance.backup";

interface BackupsOptions {
  db: Db;
  dataDir: string;
  jobs: JobQueue;
  now: () => Date;
}

export function createBackups({ db, dataDir, jobs, now }: BackupsOptions) {
  const dir = backupDirOf(dataDir);

  function isRunning(): boolean {
    const status = findLatestJob(db, JOB)?.status;
    return status === "queued" || status === "running";
  }

  return {
    list(): { backups: BackupItem[]; running: boolean; failed: string | null } {
      const backups = listBackups(dir);
      const latest = findLatestJob(db, JOB);
      const newest = backups.find((file) => file.kind === "manual")?.createdAt.getTime() ?? 0;
      // Only a failure no copy has made up for since is still news.
      const failed =
        latest?.status === "failed" && (latest.finishedAt?.getTime() ?? 0) > newest
          ? (latest.lastError ?? "")
          : null;
      return {
        backups: backups.map((file) => ({
          name: file.name,
          kind: file.kind,
          createdAt: file.createdAt.toISOString(),
          bytes: file.bytes,
        })),
        running: isRunning(),
        failed,
      };
    },

    /** False when a copy is already on its way. */
    request(): boolean {
      if (isRunning()) return false;
      // One attempt: a full disk stays full, and the admin sees the failure at once.
      jobs.enqueue(JOB, {}, { dedupeKey: JOB, maxAttempts: 1 });
      return true;
    },

    make(): void {
      backupDatabase(db, dir, "manual", now(), BACKUPS_KEPT);
    },

    /**
     * A copy to download, found by its name among the copies rather than joined into a path,
     * so that no name can reach another file.
     */
    open(name: string): { stream: ReadableStream; bytes: number } | undefined {
      const file = listBackups(dir).find((backup) => backup.name === name);
      if (!file) return undefined;
      const stream = Readable.toWeb(createReadStream(path.join(dir, file.name))) as ReadableStream;
      return { stream, bytes: file.bytes };
    },
  };
}

export type Backups = ReturnType<typeof createBackups>;
