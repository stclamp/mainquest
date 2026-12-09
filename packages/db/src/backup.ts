import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { Db } from "./client.js";

export type BackupKind = "manual" | "cli" | "migration";

export interface BackupFile {
  name: string;
  kind: BackupKind;
  createdAt: Date;
  bytes: number;
}

const PREFIXES: [string, BackupKind][] = [
  ["manual-", "manual"],
  ["cli-", "cli"],
  ["pre-migration-", "migration"],
];

// The moment as a file name allows: an ISO time with ":" and "." turned into "-".
const STAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/u;

function stampOf(date: Date): string {
  return date.toISOString().replaceAll(/[:.]/g, "-");
}

function parseStamp(text: string): Date | undefined {
  const match = STAMP.exec(text);
  if (!match) return undefined;
  const [, day, hours, minutes, seconds, ms] = match;
  const date = new Date(
    `${day ?? ""}T${hours ?? ""}:${minutes ?? ""}:${seconds ?? ""}.${ms ?? ""}Z`,
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** The copies in `dir`, newest first. Files the server didn't make are not listed. */
export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .flatMap((name): BackupFile[] => {
      if (!name.endsWith(".db")) return [];
      const prefix = PREFIXES.find(([start]) => name.startsWith(start));
      if (!prefix) return [];
      const createdAt = parseStamp(name.slice(prefix[0].length));
      if (!createdAt) return [];
      const stat = statSync(path.join(dir, name), { throwIfNoEntry: false });
      if (!stat?.isFile()) return [];
      return [{ name, kind: prefix[1], createdAt, bytes: stat.size }];
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.name.localeCompare(a.name));
}

/**
 * Copies the database into `dir` while it stays in use, and keeps the newest `keep` copies made
 * by hand or by the command. Copies made before a migration are the server's own and stay.
 */
export function backupDatabase(
  db: Db,
  dir: string,
  kind: "manual" | "cli",
  now: Date,
  keep: number,
): BackupFile {
  mkdirSync(dir, { recursive: true });
  const name = `${kind}-${stampOf(now)}.db`;
  // Unlike a file copy, this includes whatever is still in the WAL. Going through a temporary
  // file means a copy cut short never shows up in the list as if it were whole.
  // Named after the copy, so that two copies made at once never write into the same file.
  const partial = path.join(dir, `${name}.partial`);
  rmSync(partial, { force: true });
  try {
    db.$client.prepare("VACUUM INTO ?").run(partial);
    renameSync(partial, path.join(dir, name));
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }

  const own = listBackups(dir).filter((file) => file.kind !== "migration");
  for (const old of own.slice(keep)) rmSync(path.join(dir, old.name), { force: true });

  const made = listBackups(dir).find((file) => file.name === name);
  if (!made) throw new Error("The copy disappeared as soon as it was made");
  return made;
}
