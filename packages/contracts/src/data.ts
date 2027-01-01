import { oc } from "@orpc/contract";
import { z } from "zod";
import { connectionProviderSchema } from "./connections.js";
import { languageSchema } from "./language.js";
import {
  DAY_MINUTES,
  DIARY_TEXT_MAX_LENGTH,
  PLAYTHROUGH_NOTE_MAX_LENGTH,
  playthroughResultSchema,
} from "./diary.js";
import {
  diaryViewSchema,
  libraryStatusSchema,
  libraryViewSchema,
  NOTE_MAX_LENGTH,
  ratingSchema,
} from "./library.js";

export const EXPORT_FORMAT = "mainquest-export";
/** Raised whenever a file of the new version could not be read by the previous one. */
export const EXPORT_VERSION = 1;
/** Checked in the browser too, so that nobody waits for an upload the server will refuse. */
export const IMPORT_MAX_BYTES = 200 * 1024 * 1024;
/** Copies made by hand or by the command that are kept; older ones go. */
export const BACKUPS_KEPT = 7;

const moment = z.iso.datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const ref = z.string().min(1).max(40);
const externalId = z.string().min(1).max(200);
const platform = z.string().max(100).nullable();

const exportGame = z.object({
  ref,
  name: z.string().max(1000),
  igdbId: z.string().regex(/^\d{1,20}$/u),
});

const exportPlaythrough = z.object({
  platform,
  startedOn: day.nullable(),
  finishedOn: day.nullable(),
  result: playthroughResultSchema,
  note: z.string().max(PLAYTHROUGH_NOTE_MAX_LENGTH),
  createdAt: moment,
});

const exportDiaryEntry = z.object({
  date: day,
  minutes: z.number().int().min(0).max(DAY_MINUTES).nullable(),
  platform,
  text: z.string().max(DIARY_TEXT_MAX_LENGTH),
  createdAt: moment,
  updatedAt: moment,
});

const exportEntry = z.object({
  game: ref,
  status: libraryStatusSchema,
  rating: ratingSchema.nullable(),
  note: z.string().max(NOTE_MAX_LENGTH),
  addedAt: moment,
  updatedAt: moment,
  playthroughs: z.array(exportPlaythrough),
  diary: z.array(exportDiaryEntry),
});

const exportActivity = z.object({
  game: ref.nullable(),
  kind: z.enum(["added", "rated", "status", "imported"]),
  date: day,
  value: z.string().max(100),
  /** The service of an import. */
  provider: connectionProviderSchema.nullable(),
  at: moment,
});

const exportItem = z.object({
  externalId,
  name: z.string().max(1000),
  minutes: z.number().int().min(0),
  lastPlayedAt: moment.nullable(),
  state: z.enum(["pending", "matched", "unmatched", "hidden", "removed", "skipped"]),
  game: ref.nullable(),
  matchedBy: z.enum(["steam_id", "psn_id", "xbox_id", "epic_id", "title", "user"]).nullable(),
  hintDismissedAt: moment.nullable(),
  /** The store ID the catalog knows an Xbox or Epic game by; files from before Xbox have none. */
  storeId: z.string().max(100).nullable().optional(),
});

const exportSnapshot = z.object({
  externalId,
  date: day,
  minutes: z.number().int().min(0),
  takenAt: moment,
  lastPlayedAt: moment.nullable(),
});

const exportChange = z.object({
  externalId,
  takenAt: moment,
  minutes: z.number().int(),
  startedAt: moment.nullable(),
});

const exportConnection = z.object({
  provider: connectionProviderSchema,
  externalId: externalId.nullable(),
  profileInput: z.string().max(1000),
  displayName: z.string().max(1000).nullable(),
  /** False for an account disconnected earlier, kept for the history of its hours. */
  live: z.boolean(),
  createdAt: moment,
  syncedAt: moment.nullable(),
  items: z.array(exportItem),
  snapshots: z.array(exportSnapshot),
  changes: z.array(exportChange),
});

/**
 * Everything a person has on a server, to move to another one. Games are known by their IGDB
 * ID, and the name is only there for whoever reads the file: the catalog comes from IGDB again.
 */
export const exportFileSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: moment,
  account: z.object({ name: z.string(), email: z.string() }),
  settings: z.object({
    libraryView: libraryViewSchema,
    showNames: z.boolean(),
    diaryView: diaryViewSchema,
    timeZone: z.string().max(100).nullable(),
    // Files from before the choice existed leave it to the browser, as it was then.
    language: languageSchema.nullable().default(null),
  }),
  games: z.array(exportGame),
  library: z.array(exportEntry),
  activity: z.array(exportActivity),
  connections: z.array(exportConnection),
});

export type ExportFile = z.infer<typeof exportFileSchema>;
export type ExportGame = z.infer<typeof exportGame>;
export type ExportEntry = z.infer<typeof exportEntry>;
export type ExportActivity = z.infer<typeof exportActivity>;
export type ExportConnection = z.infer<typeof exportConnection>;
export type ExportItem = z.infer<typeof exportItem>;
export type ExportSnapshot = z.infer<typeof exportSnapshot>;
export type ExportChange = z.infer<typeof exportChange>;

/** Why an upload was turned away, as the import answers with it. */
export const importRefusalSchema = z.enum([
  "import_running",
  "library_not_empty",
  "catalog_unconfigured",
  "invalid_file",
  "newer_version",
  "too_large",
]);
export type ImportRefusal = z.infer<typeof importRefusalSchema>;

const importStatus = z.object({
  status: z.enum(["running", "done", "failed"]),
  total: z.number().int(),
  done: z.number().int(),
  /** Imported games, once it is done. */
  imported: z.number().int(),
  missing: z.array(z.string()),
  error: z.string().nullable(),
  createdAt: moment,
  finishedAt: moment.nullable(),
});
export type ImportStatus = z.infer<typeof importStatus>;

export const dataContract = {
  importStatus: oc
    .route({ method: "GET", path: "/data/import" })
    .output(z.object({ import: importStatus.nullable() })),
};

const backupKind = z.enum(["manual", "cli", "migration"]);
export type BackupKind = z.infer<typeof backupKind>;

const backupItem = z.object({
  name: z.string(),
  kind: backupKind,
  createdAt: moment,
  bytes: z.number().int(),
});
export type BackupItem = z.infer<typeof backupItem>;

export const adminBackupsContract = {
  list: oc.route({ method: "GET", path: "/admin/backups" }).output(
    z.object({
      backups: z.array(backupItem),
      /** A copy is queued or being made. */
      running: z.boolean(),
      /** The last copy by hand failed after it was asked for, and nothing newer came. */
      failed: z.string().nullable(),
    }),
  ),
  create: oc
    .route({ method: "POST", path: "/admin/backups" })
    .output(z.object({}))
    .errors({ BACKUP_RUNNING: { status: 409 } }),
};
