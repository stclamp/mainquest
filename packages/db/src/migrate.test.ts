import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initDatabase, openSqlite, runMigrations } from "./index.js";
import { defaultMigrationsFolder } from "./migrate.js";

let dir: string;
let migrationsFolder: string;
let backupDir: string;
const opened: Database.Database[] = [];

function open(): Database.Database {
  const sqlite = openSqlite(path.join(dir, "data", "test.db"));
  opened.push(sqlite);
  return sqlite;
}

function writeMigrationsAt(...migrations: { when: number; sql: string }[]): void {
  mkdirSync(path.join(migrationsFolder, "meta"), { recursive: true });
  const entries = migrations.map(({ when, sql }, idx) => {
    const tag = `000${String(idx)}_test`;
    writeFileSync(path.join(migrationsFolder, `${tag}.sql`), sql);
    return { idx, version: "6", when, tag, breakpoints: true };
  });
  writeFileSync(
    path.join(migrationsFolder, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "sqlite", entries }),
  );
}

function writeMigrations(...sqls: string[]): void {
  writeMigrationsAt(...sqls.map((sql, idx) => ({ when: 1000 + idx, sql })));
}

function migrateTest(sqlite: Database.Database): string | undefined {
  return runMigrations(sqlite, { migrationsFolder, backupDir });
}

function backups(): string[] {
  try {
    return readdirSync(backupDir);
  } catch {
    return [];
  }
}

const CREATE_NOTE = "CREATE TABLE note (id integer PRIMARY KEY, text text NOT NULL);";

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "mainquest-db-"));
  migrationsFolder = path.join(dir, "migrations");
  backupDir = path.join(dir, "backups");
});

afterEach(() => {
  for (const sqlite of opened.splice(0)) {
    sqlite.close();
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("openSqlite", () => {
  it("creates missing folders and enables WAL and foreign keys", () => {
    const sqlite = open();

    expect(sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});

describe("runMigrations", () => {
  it("applies migrations to a new database without a backup", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();

    expect(migrateTest(sqlite)).toBeUndefined();

    sqlite.prepare("INSERT INTO note (text) VALUES ('hi')").run();
    expect(backups()).toEqual([]);
  });

  it("does nothing on a repeated start", () => {
    writeMigrations(CREATE_NOTE);
    migrateTest(open());
    const sqlite = open();
    sqlite.prepare("INSERT INTO note (text) VALUES ('kept')").run();

    expect(migrateTest(sqlite)).toBeUndefined();

    expect(sqlite.prepare("SELECT text FROM note").all()).toEqual([{ text: "kept" }]);
    expect(backups()).toEqual([]);
  });

  it("backs up the data, including the WAL, before applying a new migration", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);
    sqlite.prepare("INSERT INTO note (text) VALUES ('before')").run();

    writeMigrations(CREATE_NOTE, "ALTER TABLE note ADD COLUMN extra text;");
    const backupFile = migrateTest(sqlite);

    expect(backupFile).toBeDefined();
    const copy = new Database(backupFile ?? "", { readonly: true });
    opened.push(copy);
    expect(copy.prepare("SELECT * FROM note").all()).toEqual([{ id: 1, text: "before" }]);
    expect(sqlite.prepare("SELECT * FROM note").all()).toEqual([
      { id: 1, text: "before", extra: null },
    ]);
  });

  it("rolls back a failed migration and keeps the backup", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);
    sqlite.prepare("INSERT INTO note (text) VALUES ('safe')").run();

    writeMigrations(
      CREATE_NOTE,
      "DELETE FROM note;\n--> statement-breakpoint\nINSERT INTO missing VALUES (1);",
    );

    expect(() => migrateTest(sqlite)).toThrow();
    expect(sqlite.prepare("SELECT text FROM note").all()).toEqual([{ text: "safe" }]);
    expect(backups()).toHaveLength(1);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("makes one backup however many times a failing migration is retried", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);

    writeMigrations(CREATE_NOTE, "INSERT INTO missing VALUES (1);");
    expect(() => migrateTest(sqlite)).toThrow();
    expect(() => migrateTest(sqlite)).toThrow();

    expect(backups()).toHaveLength(1);
  });

  it("refreshes the backup when the data changed since the failed attempt", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);

    writeMigrations(CREATE_NOTE, "INSERT INTO missing VALUES (1);");
    expect(() => migrateTest(sqlite)).toThrow();
    sqlite.prepare("INSERT INTO note (text) VALUES ('written later')").run();
    sqlite.exec("CREATE TABLE missing (id integer);");
    const backupFile = migrateTest(sqlite);

    expect(backups()).toHaveLength(1);
    const copy = new Database(backupFile ?? "", { readonly: true });
    opened.push(copy);
    expect(copy.prepare("SELECT text FROM note").all()).toEqual([{ text: "written later" }]);
  });

  it("replaces a leftover from an interrupted backup", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);
    mkdirSync(backupDir);
    writeFileSync(path.join(backupDir, "backup.partial"), "cut short");

    writeMigrations(CREATE_NOTE, "ALTER TABLE note ADD COLUMN extra text;");
    const backupFile = migrateTest(sqlite);

    expect(backups()).toEqual([path.basename(backupFile ?? "")]);
  });

  it("applies a migration dated before one already applied", () => {
    const applied = { when: 2000, sql: CREATE_NOTE };
    writeMigrationsAt(applied);
    const sqlite = open();
    migrateTest(sqlite);

    writeMigrationsAt({ when: 1000, sql: "CREATE TABLE late (id integer PRIMARY KEY);" }, applied);
    migrateTest(sqlite);

    expect(sqlite.prepare("SELECT count(*) AS n FROM late").get()).toEqual({ n: 0 });
  });

  it("applies a migration that repeats the text of an earlier one", () => {
    const addColumn = "ALTER TABLE note ADD COLUMN x text;";
    const dropColumn = "ALTER TABLE note DROP COLUMN x;";
    writeMigrations(CREATE_NOTE, addColumn, dropColumn);
    const sqlite = open();
    migrateTest(sqlite);

    writeMigrations(CREATE_NOTE, addColumn, dropColumn, addColumn);
    migrateTest(sqlite);

    const columns = sqlite.prepare("SELECT name FROM pragma_table_info('note')").all();
    expect(columns).toContainEqual({ name: "x" });
  });

  it("does not re-run an applied migration when its file changes", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);

    writeMigrations(`${CREATE_NOTE}\n`);

    expect(() => migrateTest(sqlite)).not.toThrow();
  });

  it("stops before migrating when the backup fails", () => {
    writeMigrations(CREATE_NOTE);
    const sqlite = open();
    migrateTest(sqlite);
    writeMigrations(CREATE_NOTE, "ALTER TABLE note ADD COLUMN extra text;");
    writeFileSync(backupDir, "a file where the folder should be");

    expect(() => migrateTest(sqlite)).toThrow();

    const columns = sqlite.prepare("SELECT name FROM pragma_table_info('note')").all();
    expect(columns).toEqual([{ name: "id" }, { name: "text" }]);
  });

  it("keeps referencing rows when a migration rebuilds a table", () => {
    const tables = `CREATE TABLE parent (id integer PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE child (id integer PRIMARY KEY, parent_id integer REFERENCES parent(id) ON DELETE CASCADE);`;
    writeMigrations(tables);
    const sqlite = open();
    migrateTest(sqlite);
    sqlite.prepare("INSERT INTO parent VALUES (1)").run();
    sqlite.prepare("INSERT INTO child VALUES (1, 1)").run();

    writeMigrations(
      tables,
      `CREATE TABLE new_parent (id integer PRIMARY KEY, name text);
--> statement-breakpoint
INSERT INTO new_parent (id) SELECT id FROM parent;
--> statement-breakpoint
DROP TABLE parent;
--> statement-breakpoint
ALTER TABLE new_parent RENAME TO parent;`,
    );
    migrateTest(sqlite);

    expect(sqlite.prepare("SELECT * FROM child").all()).toEqual([{ id: 1, parent_id: 1 }]);
  });
});

describe("runMigrations with broken references", () => {
  it("rolls back a migration that leaves a foreign key violation", () => {
    const tables = `CREATE TABLE parent (id integer PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE child (id integer PRIMARY KEY, parent_id integer);`;
    writeMigrations(tables);
    const sqlite = open();
    migrateTest(sqlite);
    sqlite.prepare("INSERT INTO child VALUES (1, 99)").run();

    writeMigrations(
      tables,
      `CREATE TABLE new_child (id integer PRIMARY KEY, parent_id integer REFERENCES parent(id));
--> statement-breakpoint
INSERT INTO new_child SELECT * FROM child;
--> statement-breakpoint
DROP TABLE child;
--> statement-breakpoint
ALTER TABLE new_child RENAME TO child;`,
    );

    expect(() => migrateTest(sqlite)).toThrow("broken foreign keys");
    expect(
      sqlite.prepare("SELECT count(*) AS n FROM pragma_foreign_key_list('child')").get(),
    ).toEqual({ n: 0 });
    // The failed migration stays pending and runs again on the next start.
    expect(() => migrateTest(sqlite)).toThrow("broken foreign keys");
  });
});

/** The real migrations up to, but not including, the one with the given tag. */
function migrationsBefore(tag: string): void {
  cpSync(defaultMigrationsFolder, migrationsFolder, { recursive: true });
  const journalFile = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex((entry) => entry.tag.endsWith(tag));
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(journalFile, JSON.stringify(journal));
}

describe("snapshots per sync", () => {
  it("gives snapshots from before the morning of their day and keeps them all", () => {
    migrationsBefore("cloudy_patch");
    const sqlite = open();
    migrateTest(sqlite);
    sqlite.exec(`
      INSERT INTO user (id, name, email) VALUES ('u', 'Ada', 'ada@example.com');
      INSERT INTO connection (id, user_id, provider, profile_input, status, created_at)
        VALUES ('c', 'u', 'psn', 'ada', 'ok', 0);
      INSERT INTO playtime_snapshot (connection_id, external_id, date, minutes)
        VALUES ('c', 'g', '2026-11-11', 2320), ('c', 'g', '2026-11-13', 2639);
    `);

    runMigrations(sqlite, { migrationsFolder: defaultMigrationsFolder, backupDir });

    expect(
      sqlite
        .prepare(
          "SELECT date, minutes, taken_at, last_played_at FROM playtime_snapshot ORDER BY date",
        )
        .all(),
    ).toEqual([
      {
        date: "2026-11-11",
        minutes: 2320,
        taken_at: Date.parse("2026-11-11T03:00:00Z"),
        last_played_at: null,
      },
      {
        date: "2026-11-13",
        minutes: 2639,
        taken_at: Date.parse("2026-11-13T03:00:00Z"),
        last_played_at: null,
      },
    ]);
  });
});

describe("games started between syncs", () => {
  it("get zero hours at the sync before their first snapshot", () => {
    migrationsBefore("newly_started_baseline");
    const sqlite = open();
    migrateTest(sqlite);
    const first = Date.parse("2026-11-15T02:00:00Z");
    const second = Date.parse("2026-11-16T02:00:00Z");
    const evening = Date.parse("2026-11-15T19:00:00Z");
    const longAgo = Date.parse("2026-10-01T19:00:00Z");
    sqlite.exec(`
      INSERT INTO user (id, name, email) VALUES ('u', 'Ada', 'ada@example.com');
      INSERT INTO connection (id, user_id, provider, profile_input, status, created_at)
        VALUES ('c', 'u', 'steam', 'ada', 'ok', 0);
      INSERT INTO playtime_snapshot (connection_id, external_id, date, minutes, taken_at, last_played_at)
        VALUES
          ('c', 'old', '2026-11-14', 100, ${String(first)}, NULL),
          ('c', 'old', '2026-11-15', 160, ${String(second)}, ${String(evening)}),
          ('c', 'new', '2026-11-15', 81, ${String(second)}, ${String(evening)}),
          ('c', 'stale', '2026-11-15', 300, ${String(second)}, ${String(longAgo)}),
          ('c', 'unknown', '2026-11-15', 50, ${String(second)}, NULL);
    `);

    runMigrations(sqlite, { migrationsFolder: defaultMigrationsFolder, backupDir });

    expect(
      sqlite
        .prepare(
          "SELECT external_id, date, minutes, taken_at FROM playtime_snapshot ORDER BY external_id, taken_at",
        )
        .all(),
    ).toEqual([
      { external_id: "new", date: "2026-11-14", minutes: 0, taken_at: first },
      { external_id: "new", date: "2026-11-15", minutes: 81, taken_at: second },
      { external_id: "old", date: "2026-11-14", minutes: 100, taken_at: first },
      { external_id: "old", date: "2026-11-15", minutes: 160, taken_at: second },
      { external_id: "stale", date: "2026-11-15", minutes: 300, taken_at: second },
      { external_id: "unknown", date: "2026-11-15", minutes: 50, taken_at: second },
    ]);
  });
});

describe("initDatabase", () => {
  it("creates the database in the data folder and survives a restart", () => {
    const dataDir = path.join(dir, "data");

    initDatabase(dataDir);
    initDatabase(dataDir);

    expect(readdirSync(dataDir)).toContain("mainquest.db");
    expect(readdirSync(dataDir)).not.toContain("backups");
  });
});
