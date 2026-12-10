import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  exportFileSchema,
  IMPORT_MAX_BYTES,
} from "@mainquest/contracts";
import type { ExportFile, ImportRefusal, ImportStatus, JobPayload } from "@mainquest/contracts";
import {
  findDataImport,
  findLatestDataImport,
  insertDataImport,
  isLibraryEmpty,
  updateDataImport,
  writeImportedData,
} from "@mainquest/db";
import type { DataImportRow, Db, ImportedData } from "@mainquest/db";
import { IgdbError, MAX_LIMIT } from "../../providers/igdb.js";
import type { Catalog } from "../catalog/service.js";
import type { Connections } from "../connections/service.js";
import { PermanentJobError } from "../jobs/index.js";
import type { JobContext, JobQueue } from "../jobs/index.js";

/** Why an import stopped, as the settings screen names it. */
export type ImportFailure =
  "catalog_unconfigured" | "catalog_unavailable" | "library_not_empty" | "file_missing" | "unknown";

class ImportStop extends PermanentJobError {
  constructor(readonly reason: ImportFailure) {
    super(`Import stopped: ${reason}`);
  }
}

interface ImporterOptions {
  db: Db;
  dataDir: string;
  catalog: Catalog;
  connections: Connections;
  jobs: JobQueue;
  now: () => Date;
}

function toStatus(row: DataImportRow): ImportStatus {
  return {
    status: row.status,
    total: row.total,
    done: row.done,
    imported: row.imported,
    missing: row.missing,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** Reads an upload, telling a file of a newer server apart from one that isn't ours at all. */
export function parseExport(text: string): ExportFile | "invalid_file" | "newer_version" {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "invalid_file";
  }
  if (typeof value !== "object" || value === null) return "invalid_file";
  const { format, version } = value as { format?: unknown; version?: unknown };
  if (format !== EXPORT_FORMAT) return "invalid_file";
  if (typeof version === "number" && version > EXPORT_VERSION) return "newer_version";
  const parsed = exportFileSchema.safeParse(value);
  return parsed.success ? parsed.data : "invalid_file";
}

const date = (text: string) => new Date(text);
const dateOrNull = (text: string | null) => (text === null ? null : new Date(text));

/** The file's records against this server's games; those of games left behind are dropped. */
export function toImportedData(file: ExportFile, gameOf: Map<string, string>): ImportedData {
  return {
    settings: file.settings,
    entries: file.library.flatMap((entry) => {
      const gameId = gameOf.get(entry.game);
      if (gameId === undefined) return [];
      return [
        {
          gameId,
          status: entry.status,
          rating: entry.rating,
          note: entry.note,
          addedAt: date(entry.addedAt),
          updatedAt: date(entry.updatedAt),
          playthroughs: entry.playthroughs.map((run) => ({
            ...run,
            createdAt: date(run.createdAt),
          })),
          diary: entry.diary.map((note) => ({
            ...note,
            createdAt: date(note.createdAt),
            updatedAt: date(note.updatedAt),
          })),
        },
      ];
    }),
    activity: file.activity.flatMap((event) => {
      const gameId = event.game === null ? null : gameOf.get(event.game);
      if (gameId === undefined) return [];
      return [{ ...event, gameId, at: date(event.at) }];
    }),
    connections: file.connections.map((row) => ({
      provider: row.provider,
      externalId: row.externalId,
      profileInput: row.profileInput,
      displayName: row.displayName,
      live: row.live,
      createdAt: date(row.createdAt),
      syncedAt: dateOrNull(row.syncedAt),
      items: row.items.map(({ game, ...item }) => {
        const gameId = game === null ? undefined : gameOf.get(game);
        // A match to a game that stayed behind is no match here: the person picks again.
        const lost = gameId === undefined && item.state === "matched";
        return {
          ...item,
          state: lost ? ("unmatched" as const) : item.state,
          matchedBy: gameId === undefined ? null : item.matchedBy,
          gameId: gameId ?? null,
          lastPlayedAt: dateOrNull(item.lastPlayedAt),
          hintDismissedAt: dateOrNull(item.hintDismissedAt),
          storeId: item.storeId ?? null,
        };
      }),
      snapshots: row.snapshots.map((snapshot) => ({
        ...snapshot,
        takenAt: date(snapshot.takenAt),
        lastPlayedAt: dateOrNull(snapshot.lastPlayedAt),
      })),
      changes: row.changes.map((change) => ({
        ...change,
        takenAt: date(change.takenAt),
        startedAt: dateOrNull(change.startedAt),
      })),
    })),
  };
}

export function createImporter({ db, dataDir, catalog, connections, jobs, now }: ImporterOptions) {
  const folder = path.join(dataDir, "imports");
  const fileOf = (importId: string) => path.join(folder, `${importId}.json`);

  function stop(userId: string, importId: string, reason: ImportFailure): void {
    updateDataImport(db, userId, importId, {
      status: "failed",
      error: reason,
      finishedAt: now(),
    });
    rmSync(fileOf(importId), { force: true });
  }

  async function load(payload: JobPayload<"data.import">, job: JobContext): Promise<void> {
    const { userId, importId } = payload;
    const row = findDataImport(db, userId, importId);
    if (row?.status !== "running") return;

    let text: string;
    try {
      text = readFileSync(fileOf(importId), "utf8");
    } catch {
      throw new ImportStop("file_missing");
    }
    const file = parseExport(text);
    if (typeof file === "string") throw new ImportStop("file_missing");
    if (!catalog.isConfigured()) throw new ImportStop("catalog_unconfigured");

    // Games first, a portion at a time: those found stay in the catalog, so a restart picks
    // up where this left off without asking IGDB for them again.
    const igdbIds = [...new Set(file.games.map((game) => game.igdbId))];
    const found = new Map<string, string>();
    for (let start = 0; start < igdbIds.length; start += MAX_LIMIT) {
      const portion = igdbIds.slice(start, start + MAX_LIMIT);
      let loaded: Map<string, string>;
      try {
        loaded = await catalog.loadIgdbIds(portion, job.signal);
      } catch (error) {
        if (error instanceof IgdbError && job.attempt >= job.maxAttempts) {
          throw new ImportStop("catalog_unavailable");
        }
        throw error;
      }
      for (const [igdbId, gameId] of loaded) found.set(igdbId, gameId);
      // A retry starts over from the first portion, quickly, and the count shouldn't go back.
      const done = Math.min(file.games.length, start + portion.length);
      if (done > row.done) updateDataImport(db, userId, importId, { done });
    }

    if (!isLibraryEmpty(db, userId)) throw new ImportStop("library_not_empty");
    const gameOf = new Map<string, string>();
    const missing: string[] = [];
    for (const game of file.games) {
      const gameId = found.get(game.igdbId);
      if (gameId === undefined) missing.push(game.name);
      else gameOf.set(game.ref, gameId);
    }
    const data = toImportedData(file, gameOf);
    const live = writeImportedData(db, userId, data);

    updateDataImport(db, userId, importId, {
      status: "done",
      done: file.games.length,
      imported: data.entries.length,
      missing,
      finishedAt: now(),
    });
    rmSync(fileOf(importId), { force: true });
    connections.resumeImported(
      userId,
      live.map(({ id }) => id),
    );
    jobs.enqueue("library.covers", { userId }, { userId, dedupeKey: `covers:${userId}` });
  }

  return {
    status(userId: string): ImportStatus | null {
      const row = findLatestDataImport(db, userId);
      return row ? toStatus(row) : null;
    },

    /**
     * Checks an upload and queues it. Everything from the checks to the queued job happens
     * without waiting, so two uploads at once can't both pass.
     */
    start(userId: string, text: string, bytes: number): ImportRefusal | ImportStatus {
      if (findLatestDataImport(db, userId)?.status === "running") return "import_running";
      if (!isLibraryEmpty(db, userId)) return "library_not_empty";
      if (!catalog.isConfigured()) return "catalog_unconfigured";
      if (bytes > IMPORT_MAX_BYTES) return "too_large";
      const file = parseExport(text);
      if (typeof file === "string") return file;

      const importId = insertDataImport(db, userId, file.games.length, now());
      mkdirSync(folder, { recursive: true });
      writeFileSync(fileOf(importId), text);
      jobs.enqueue("data.import", { userId, importId }, { userId });
      const row = findDataImport(db, userId, importId);
      if (!row) throw new Error("The import disappeared as soon as it was made");
      return toStatus(row);
    },

    async run(payload: JobPayload<"data.import">, job: JobContext): Promise<void> {
      try {
        await load(payload, job);
      } catch (error) {
        const last = error instanceof PermanentJobError || job.attempt >= job.maxAttempts;
        if (last) {
          stop(
            payload.userId,
            payload.importId,
            error instanceof ImportStop ? error.reason : "unknown",
          );
        }
        throw error;
      }
    },
  };
}

export type Importer = ReturnType<typeof createImporter>;
