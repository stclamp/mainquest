import { mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { MigrationMeta } from "drizzle-orm/migrator";

// The build copies this folder next to the bundle, so the same relative path
// works both from source and from dist.
export const defaultMigrationsFolder = fileURLToPath(new URL("./migrations", import.meta.url));

const MIGRATIONS_TABLE = "__drizzle_migrations";

export interface MigrateOptions {
  migrationsFolder: string;
  backupDir: string;
}

function pendingMigrations(sqlite: Database.Database, migrationsFolder: string): MigrationMeta[] {
  const table = sqlite
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
    .get(MIGRATIONS_TABLE);
  const applied =
    table === undefined
      ? []
      : (sqlite.prepare(`SELECT created_at AS at FROM ${MIGRATIONS_TABLE}`).all() as {
          at: number;
        }[]);
  // Matched exactly rather than against the latest timestamp, so that a
  // migration merged after a newer one still runs. The hash would not do: it
  // covers only the file's text, so editing a file would re-run it, and a later
  // migration that repeats an earlier one's text would be skipped.
  const appliedAt = new Set(applied.map((row) => row.at));
  return readMigrationFiles({ migrationsFolder }).filter(
    (migration) => !appliedAt.has(migration.folderMillis),
  );
}

function isEmpty(sqlite: Database.Database): boolean {
  return sqlite.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get() === undefined;
}

function backup(sqlite: Database.Database, backupDir: string, target: MigrationMeta): string {
  mkdirSync(backupDir, { recursive: true });
  // Named after the target, not the clock: a failing migration restarts the
  // container over and over, and a new file each time would fill the disk.
  const stamp = new Date(target.folderMillis).toISOString().replaceAll(/[:.]/g, "-");
  const file = path.join(backupDir, `pre-migration-${stamp}-${target.hash.slice(0, 8)}.db`);
  // Unlike a file copy, this includes whatever is still in the WAL. Going through
  // a temporary file keeps the previous copy intact if this one is cut short.
  const partial = path.join(backupDir, "backup.partial");
  rmSync(partial, { force: true });
  sqlite.prepare("VACUUM INTO ?").run(partial);
  renameSync(partial, file);
  return file;
}

function applyMigrations(sqlite: Database.Database, migrations: MigrationMeta[]): void {
  const apply = sqlite.transaction(() => {
    sqlite.exec(`CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      id INTEGER PRIMARY KEY,
      hash TEXT NOT NULL,
      created_at NUMERIC
    )`);
    const record = sqlite.prepare(
      `INSERT INTO ${MIGRATIONS_TABLE} (hash, created_at) VALUES (?, ?)`,
    );
    for (const migration of migrations) {
      for (const statement of migration.sql) {
        sqlite.exec(statement);
      }
      record.run(migration.hash, migration.folderMillis);
    }

    // Foreign keys are off here, so nothing else would notice broken references.
    const violations = sqlite.pragma("foreign_key_check") as unknown[];
    if (violations.length > 0) {
      throw new Error(
        `Migration left broken foreign keys, rolled back: ${JSON.stringify(violations)}`,
      );
    }
  });
  apply();
}

/**
 * Brings the database up to date. Returns the backup path if one was made: a
 * backup exists only when there is both data to lose and something to apply,
 * so ordinary restarts leave no files behind. A failed backup aborts the run.
 */
export function runMigrations(
  sqlite: Database.Database,
  { migrationsFolder, backupDir }: MigrateOptions,
): string | undefined {
  const pending = pendingMigrations(sqlite, migrationsFolder);
  const target = pending.at(-1);
  if (target === undefined) {
    return undefined;
  }
  const backupFile = isEmpty(sqlite) ? undefined : backup(sqlite, backupDir, target);

  // Drizzle rebuilds a table to alter it. With foreign keys on, dropping the old
  // table would fire ON DELETE CASCADE and wipe the rows that reference it, and
  // a migration cannot turn them off itself: the pragma is ignored inside a
  // transaction. Migrations run in one of our own so that the reference check
  // can still undo them, which the Drizzle migrator leaves no room for.
  sqlite.pragma("foreign_keys = OFF");
  try {
    applyMigrations(sqlite, pending);
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
  return backupFile;
}
