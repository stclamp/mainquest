import { EXPORT_FORMAT, EXPORT_VERSION } from "@mainquest/contracts";
import type {
  ExportActivity,
  ExportChange,
  ExportConnection,
  ExportEntry,
  ExportItem,
  ExportSnapshot,
} from "@mainquest/contracts";
import {
  findAccount,
  getUserSetting,
  listEntriesDiary,
  listEntriesPlaythroughs,
  listExportConnections,
  listExportGames,
  listItemNames,
  pageExportActivity,
  pageExportChanges,
  pageExportEntries,
  pageExportItems,
  pageExportSnapshots,
} from "@mainquest/db";
import type { ConnectionRow, Db } from "@mainquest/db";
import { CSV_BOM, csvLine } from "./csv.js";
import { zipFiles } from "./zip.js";

const PAGE_SIZE = 1000;

/** Lets the server answer other requests between pages of a long export. */
const pause = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

const iso = (date: Date | null) => (date === null ? null : date.toISOString());

/** Every page of rows, the last row's number marking where the next page starts. */
async function* pages<T extends { rowid: number }>(
  read: (after: number, limit: number) => T[],
): AsyncGenerator<T[]> {
  let after = 0;
  for (;;) {
    const rows = read(after, PAGE_SIZE);
    if (rows.length === 0) return;
    yield rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < PAGE_SIZE) return;
    after = last.rowid;
    await pause();
  }
}

/** A JSON array written a page at a time. */
async function* array<T, R extends { rowid: number }>(
  read: (after: number, limit: number) => R[],
  convert: (rows: R[]) => T[],
): AsyncGenerator<string> {
  yield "[";
  let first = true;
  for await (const rows of pages(read)) {
    const items = convert(rows);
    if (items.length === 0) continue;
    yield (first ? "" : ",") + items.map((item) => JSON.stringify(item)).join(",");
    first = false;
  }
  yield "]";
}

interface ExporterOptions {
  db: Db;
  now: () => Date;
}

interface GameRef {
  ref: string;
  name: string;
  igdbId: string;
}

export function createExporter({ db, now }: ExporterOptions) {
  function gamesOf(userId: string): Map<string, GameRef> {
    return new Map(
      listExportGames(db, userId).map(({ id, name, igdbId }, index) => [
        id,
        { ref: `g${String(index + 1)}`, name, igdbId },
      ]),
    );
  }

  function connectionFields(row: ConnectionRow) {
    return {
      provider: row.provider,
      externalId: row.externalId,
      profileInput: row.profileInput,
      displayName: row.displayName,
      live: row.status !== "disconnected",
      createdAt: row.createdAt.toISOString(),
      syncedAt: iso(row.syncedAt),
    } satisfies Omit<ExportConnection, "items" | "snapshots" | "changes">;
  }

  async function* connectionJson(row: ConnectionRow, games: Map<string, GameRef>) {
    const fields = JSON.stringify(connectionFields(row));
    yield `${fields.slice(0, -1)},"items":`;
    yield* array(
      (after, limit) => pageExportItems(db, row.id, after, limit),
      (rows) =>
        rows.map(({ item }): ExportItem => {
          const game = item.gameId === null ? undefined : games.get(item.gameId);
          return {
            externalId: item.externalId,
            name: item.name,
            minutes: item.minutes,
            lastPlayedAt: iso(item.lastPlayedAt),
            state: item.state,
            game: game?.ref ?? null,
            matchedBy: item.matchedBy,
            hintDismissedAt: iso(item.hintDismissedAt),
            storeId: item.storeId,
          };
        }),
    );
    yield ',"snapshots":';
    yield* array(
      (after, limit) => pageExportSnapshots(db, row.id, after, limit),
      (rows) =>
        rows.map(({ snapshot }): ExportSnapshot => ({
          externalId: snapshot.externalId,
          date: snapshot.date,
          minutes: snapshot.minutes,
          takenAt: snapshot.takenAt.toISOString(),
          lastPlayedAt: iso(snapshot.lastPlayedAt),
        })),
    );
    yield ',"changes":';
    yield* array(
      (after, limit) => pageExportChanges(db, row.id, after, limit),
      (rows) =>
        rows.map(({ change }): ExportChange => ({
          externalId: change.externalId,
          takenAt: change.takenAt.toISOString(),
          minutes: change.minutes,
          startedAt: iso(change.startedAt),
        })),
    );
    yield "}";
  }

  return {
    /** The whole file, a piece at a time. Undefined for a person who is gone. */
    json(userId: string): AsyncGenerator<string> | undefined {
      const account = findAccount(db, userId);
      if (!account) return undefined;
      const games = gamesOf(userId);
      const settings = getUserSetting(db, userId);

      async function* write() {
        const head = {
          format: EXPORT_FORMAT,
          version: EXPORT_VERSION,
          exportedAt: now().toISOString(),
          account,
          settings,
          games: [...games.values()],
        };
        const text = JSON.stringify(head);
        yield `${text.slice(0, -1)},"library":`;

        yield* array(
          (after, limit) => pageExportEntries(db, userId, after, limit),
          (rows) => {
            const known = rows.filter((row) => games.has(row.gameId));
            const ids = known.map((row) => row.id);
            const runs = Map.groupBy(listEntriesPlaythroughs(db, ids), (row) => row.entryId);
            const notes = Map.groupBy(listEntriesDiary(db, ids), (row) => row.entryId);
            return known.map((row): ExportEntry => ({
              game: games.get(row.gameId)?.ref ?? "",
              status: row.status,
              rating: row.rating,
              note: row.note,
              addedAt: row.addedAt.toISOString(),
              updatedAt: row.updatedAt.toISOString(),
              playthroughs: (runs.get(row.id) ?? []).map((run) => ({
                platform: run.platform,
                startedOn: run.startedOn,
                finishedOn: run.finishedOn,
                result: run.result,
                note: run.note,
                createdAt: run.createdAt.toISOString(),
              })),
              diary: (notes.get(row.id) ?? []).map((note) => ({
                date: note.date,
                minutes: note.minutes,
                platform: note.platform,
                text: note.text,
                createdAt: note.createdAt.toISOString(),
                updatedAt: note.updatedAt.toISOString(),
              })),
            }));
          },
        );

        yield ',"activity":';
        yield* array(
          (after, limit) => pageExportActivity(db, userId, after, limit),
          (rows) =>
            rows.flatMap((row): ExportActivity[] => {
              const game = row.gameId === null ? null : games.get(row.gameId);
              if (game === undefined) return [];
              return [
                {
                  game: game?.ref ?? null,
                  kind: row.kind,
                  date: row.date,
                  value: row.value,
                  provider: row.provider,
                  at: row.at.toISOString(),
                },
              ];
            }),
        );

        yield ',"connections":[';
        let first = true;
        for (const row of listExportConnections(db, userId)) {
          if (!first) yield ",";
          first = false;
          yield* connectionJson(row, games);
          await pause();
        }
        yield "]}";
      }

      return write();
    },

    /** Tables for a spreadsheet, zipped as they are read. Undefined for a person who is gone. */
    csv(userId: string): AsyncGenerator<Buffer> | undefined {
      if (!findAccount(db, userId)) return undefined;
      const games = gamesOf(userId);
      const entries = (after: number, limit: number) => pageExportEntries(db, userId, after, limit);

      async function* table(
        head: string[],
        lines: () => AsyncGenerator<string[]>,
      ): AsyncGenerator<Buffer> {
        yield Buffer.from(CSV_BOM + csvLine(head), "utf8");
        for await (const page of lines()) {
          if (page.length > 0) yield Buffer.from(page.join(""), "utf8");
        }
      }

      async function* library() {
        for await (const rows of pages(entries)) {
          yield rows.map((row) => {
            const game = games.get(row.gameId);
            return csvLine([
              game?.name,
              game?.igdbId,
              row.status,
              row.rating,
              row.note,
              row.addedAt.toISOString(),
              row.updatedAt.toISOString(),
            ]);
          });
        }
      }

      async function* playthroughs() {
        for await (const rows of pages(entries)) {
          const byEntry = new Map(rows.map((row) => [row.id, games.get(row.gameId)]));
          yield listEntriesPlaythroughs(db, [...byEntry.keys()]).map((run) => {
            const game = byEntry.get(run.entryId);
            return csvLine([
              game?.name,
              game?.igdbId,
              run.platform,
              run.startedOn,
              run.finishedOn,
              run.result,
              run.note,
            ]);
          });
        }
      }

      async function* diary() {
        for await (const rows of pages(entries)) {
          const byEntry = new Map(rows.map((row) => [row.id, games.get(row.gameId)]));
          yield listEntriesDiary(db, [...byEntry.keys()]).map((note) => {
            const game = byEntry.get(note.entryId);
            return csvLine([
              game?.name,
              game?.igdbId,
              note.date,
              note.minutes,
              note.platform,
              note.text,
            ]);
          });
        }
      }

      async function* playtime() {
        for (const row of listExportConnections(db, userId)) {
          const names = listItemNames(db, row.id);
          for await (const rows of pages((after, limit) =>
            pageExportChanges(db, row.id, after, limit),
          )) {
            yield rows.map(({ change }) =>
              csvLine([
                row.provider,
                change.externalId,
                names.get(change.externalId),
                change.takenAt.toISOString(),
                change.minutes,
                iso(change.startedAt),
              ]),
            );
          }
        }
      }

      return zipFiles(
        [
          {
            name: "library.csv",
            data: table(
              ["name", "igdb_id", "status", "rating", "note", "added_at", "updated_at"],
              library,
            ),
          },
          {
            name: "playthroughs.csv",
            data: table(
              ["name", "igdb_id", "platform", "started_on", "finished_on", "result", "note"],
              playthroughs,
            ),
          },
          {
            name: "diary.csv",
            data: table(["name", "igdb_id", "date", "minutes", "platform", "text"], diary),
          },
          {
            name: "playtime.csv",
            data: table(
              ["service", "external_id", "name", "taken_at", "minutes", "started_at"],
              playtime,
            ),
          },
        ],
        now(),
      );
    },
  };
}

export type Exporter = ReturnType<typeof createExporter>;
