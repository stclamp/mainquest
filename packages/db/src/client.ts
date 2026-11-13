import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export function openSqlite(file: string): Database.Database {
  mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  // SQLite's own lower() and NOCASE only know ASCII, which would leave non-Latin titles
  // case-sensitive and put every accented letter after "z".
  sqlite.function("unicode_lower", { deterministic: true }, (text) => String(text).toLowerCase());
  sqlite.function("title_sort_key", { deterministic: true }, (text) =>
    String(text)
      .normalize("NFD")
      .replace(/\p{Mark}/gu, "")
      .toLowerCase(),
  );
  return sqlite;
}

export function createDb(sqlite: Database.Database): Db {
  return drizzle(sqlite, { schema });
}

/**
 * Runs writes of several tables as one: all of them or none. Queries made inside go through the
 * same connection, so the repositories need no transaction object of their own. Nested calls
 * become savepoints.
 */
export function inTransaction<T>(db: Db, run: () => T): T {
  return db.$client.transaction(run)();
}
