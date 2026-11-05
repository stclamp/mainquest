import path from "node:path";
import { createDb, openSqlite } from "./client.js";
import type { Db } from "./client.js";
import { defaultMigrationsFolder, runMigrations } from "./migrate.js";

export { createDb, openSqlite } from "./client.js";
export type { Db } from "./client.js";
export { runMigrations } from "./migrate.js";
export { account, session, user, verification } from "./schema.js";
export { hasUsers, listUsers } from "./users.js";
export type { MigrateOptions } from "./migrate.js";

const DATABASE_FILE = "mainquest.db";
const BACKUP_DIR = "backups";

/** Opens the database in `dataDir`, creating it if needed, and migrates it. */
export function initDatabase(dataDir: string): Db {
  const sqlite = openSqlite(path.join(dataDir, DATABASE_FILE));
  try {
    runMigrations(sqlite, {
      migrationsFolder: defaultMigrationsFolder,
      backupDir: path.join(dataDir, BACKUP_DIR),
    });
  } catch (error) {
    sqlite.close();
    throw error;
  }
  return createDb(sqlite);
}
