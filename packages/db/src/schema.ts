import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Tables are added here by the modules that own them.

// Shaped by the auth library: its adapter reads and writes these columns by name.
const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
};

export const user = sqliteTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text(),
  role: text().notNull().default("member"),
  banned: integer({ mode: "boolean" }).notNull().default(false),
  banReason: text("ban_reason"),
  banExpires: integer("ban_expires", { mode: "timestamp_ms" }),
  ...timestamps,
});

export const session = sqliteTable(
  "session",
  {
    id: text().primaryKey(),
    token: text().notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    impersonatedBy: text("impersonated_by"),
    ...timestamps,
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text().primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text(),
    password: text(),
    ...timestamps,
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ...timestamps,
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const authLink = sqliteTable(
  "auth_link",
  {
    id: text().primaryKey(),
    kind: text({ enum: ["invite", "reset"] }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    // Set on password resets only: an invite has nobody to point at yet.
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    // Empty for links made from the command line, and for admins deleted since.
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("auth_link_user_id_idx").on(table.userId)],
);

export const instanceSetting = sqliteTable("instance_setting", {
  key: text().primaryKey(),
  value: text().notNull(),
});

export interface GamePlatform {
  slug: string;
  name: string;
}

// Shared by everyone on the server, which is why deleting a person leaves it in place.
export const game = sqliteTable(
  "game",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    releaseYear: integer("release_year"),
    genres: text({ mode: "json" }).$type<string[]>().notNull(),
    platforms: text({ mode: "json" }).$type<GamePlatform[]>().notNull(),
    summary: text(),
    // IGDB has its text in English only. Empty when the store has no Russian one.
    summaryRu: text("summary_ru"),
    // Set once the store has been asked, so a game without a translation isn't asked again.
    summaryRuCheckedAt: integer("summary_ru_checked_at", { mode: "timestamp_ms" }),
    igdbUrl: text("igdb_url").notNull(),
    coverImageId: text("cover_image_id"),
    backgroundImageId: text("background_image_id"),
    logoImageId: text("logo_image_id"),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // Every image request looks its ID up, and a page of covers is many requests.
    index("game_cover_image_id_idx").on(table.coverImageId),
    index("game_background_image_id_idx").on(table.backgroundImageId),
    index("game_logo_image_id_idx").on(table.logoImageId),
  ],
);

export const gameExternalId = sqliteTable(
  "game_external_id",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => game.id, { onDelete: "cascade" }),
    provider: text({ enum: ["igdb", "steam", "psn", "xbox", "epic"] }).notNull(),
    externalId: text("external_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.externalId] }),
    index("game_external_id_game_id_idx").on(table.gameId),
  ],
);

export const libraryEntry = sqliteTable(
  "library_entry",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    gameId: text("game_id")
      .notNull()
      .references(() => game.id),
    status: text({ enum: ["unsorted", "playing", "completed", "want", "dropped"] }).notNull(),
    rating: integer(),
    note: text().notNull().default(""),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("library_entry_user_game_idx").on(table.userId, table.gameId),
    index("library_entry_user_updated_idx").on(table.userId, table.updatedAt),
  ],
);

// Apart from `user`, whose columns belong to the auth library.
export const userSetting = sqliteTable("user_setting", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  libraryView: text("library_view", { enum: ["grid6", "grid5", "list"] })
    .notNull()
    .default("grid6"),
  showNames: integer("show_names", { mode: "boolean" }).notNull().default(false),
  diaryView: text("diary_view", { enum: ["feed", "calendar"] })
    .notNull()
    .default("feed"),
  // IANA name, as the browser reports it. Empty until it has, and the server's own zone counts.
  timeZone: text("time_zone"),
  // Empty until the person picks one, and the browser's language counts.
  language: text("language", { enum: ["en", "ru"] }),
});

// Background work that has to survive a restart. Each type validates its own payload.
export const job = sqliteTable(
  "job",
  {
    id: text().primaryKey(),
    type: text().notNull(),
    payload: text({ mode: "json" }).$type<unknown>().notNull(),
    // Empty for the server's own upkeep, which belongs to nobody.
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    status: text({ enum: ["queued", "running", "done", "failed"] }).notNull(),
    attempts: integer().notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),
    runAt: integer("run_at", { mode: "timestamp_ms" }).notNull(),
    lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
    dedupeKey: text("dedupe_key"),
    lastError: text("last_error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("job_status_run_at_idx").on(table.status, table.runAt),
    index("job_user_id_idx").on(table.userId),
    // Only while the work is pending: a finished job must not block the next one.
    uniqueIndex("job_dedupe_key_idx")
      .on(table.dedupeKey)
      .where(sql`${table.status} in ('queued', 'running')`),
  ],
);

export const CONNECTION_STATUSES = [
  "pending",
  "syncing",
  "ok",
  "private",
  "not_found",
  "unavailable",
  "no_key",
  // The admin's PlayStation token stopped working: theirs to renew, not the person's.
  "key_expired",
  // The person's own sign-in to the service ended: theirs to renew.
  "signed_out",
  "disconnected",
] as const;

// A disconnected row stays: the imported games and the history of hours hang on it.
export const connection = sqliteTable(
  "connection",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }).notNull(),
    // Unknown until a custom profile name is looked up.
    externalId: text("external_id"),
    profileInput: text("profile_input").notNull(),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    status: text({ enum: CONNECTION_STATUSES }).notNull(),
    statusDetail: text("status_detail"),
    syncedAt: integer("synced_at", { mode: "timestamp_ms" }),
    // Portions of matching in the current run, for the progress shown while it lasts.
    // The sync job that started the current run: portions left from an earlier run don't count.
    runId: text("run_id"),
    runTotal: integer("run_total").notNull().default(0),
    runDone: integer("run_done").notNull().default(0),
    // When the current run started: a PlayStation sync counts its daily limit from the start of
    // the last one that succeeded, and that is only known once it has.
    runStartedAt: integer("run_started_at", { mode: "timestamp_ms" }),
    // The person's own sign-in to the service, encrypted; only Epic Games needs one. Never leaves
    // the server: not in answers, not in exports.
    credentials: text(),
    signedInAt: integer("signed_in_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // One live connection per service, while earlier accounts keep their history.
    uniqueIndex("connection_user_provider_live_idx")
      .on(table.userId, table.provider)
      .where(sql`${table.status} <> 'disconnected'`),
    uniqueIndex("connection_user_provider_account_idx")
      .on(table.userId, table.provider, table.externalId)
      .where(sql`${table.externalId} is not null`),
  ],
);

export const importItem = sqliteTable(
  "import_item",
  {
    id: text().primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text().notNull(),
    minutes: integer().notNull(),
    lastPlayedAt: integer("last_played_at", { mode: "timestamp_ms" }),
    // `removed`: taken out of the collection by the person, so a sync must not bring it back.
    // `skipped`: no game at all (an add-on, a soundtrack), kept so that it isn't asked about again.
    state: text({
      enum: ["pending", "matched", "unmatched", "hidden", "removed", "skipped"],
    }).notNull(),
    gameId: text("game_id").references(() => game.id),
    matchedBy: text("matched_by", {
      enum: ["steam_id", "psn_id", "xbox_id", "epic_id", "title", "user"],
    }),
    hintDismissedAt: integer("hint_dismissed_at", { mode: "timestamp_ms" }),
    // When the service was asked which trophy sets belong to this game. Asked once, because
    // every question costs a request against a limit that can get the account banned.
    achievementsCheckedAt: integer("achievements_checked_at", { mode: "timestamp_ms" }),
    // The store ID the catalog knows the game by, where it differs from `externalId`: Xbox names
    // a game by its title ID, but IGDB knows it by its Microsoft Store ID. Epic Games: the offer.
    storeId: text("store_id"),
  },
  (table) => [
    uniqueIndex("import_item_connection_external_idx").on(table.connectionId, table.externalId),
    index("import_item_game_id_idx").on(table.gameId),
  ],
);

// Keyed by the store's ID rather than the game, so that hours keep a history before a match.
export const playtimeSnapshot = sqliteTable(
  "playtime_snapshot",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    // The person's own calendar day the snapshot tells of, YYYY-MM-DD: a morning one closes the
    // evening before.
    date: text().notNull(),
    minutes: integer().notNull(),
    // When the snapshot was taken and when the game was last started by then, as the service
    // says. Together they tell which day the play between two snapshots belongs to.
    takenAt: integer("taken_at", { mode: "timestamp_ms" }).notNull(),
    lastPlayedAt: integer("last_played_at", { mode: "timestamp_ms" }),
  },
  // One per sync rather than per day: two syncs of one day each close a different stretch of play.
  (table) => [
    primaryKey({ columns: [table.connectionId, table.externalId, table.takenAt] }),
    index("playtime_snapshot_connection_date_idx").on(table.connectionId, table.date),
  ],
);

// The play between neighbouring snapshots of a game, kept so that years of hours read quickly:
// the snapshots of hundreds of games, synced twice a day, run into the hundreds of thousands. Worked
// out from `playtime_snapshot` whenever a game's hours change, without a time zone: the day is
// found at reading time, by the same rule the diary uses on the snapshots.
export const playtimeChange = sqliteTable(
  "playtime_change",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    // The later of the two snapshots.
    takenAt: integer("taken_at", { mode: "timestamp_ms" }).notNull(),
    minutes: integer().notNull(),
    // The game's last start, when it came between the two snapshots.
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
  },
  (table) => [primaryKey({ columns: [table.connectionId, table.externalId, table.takenAt] })],
);

// What the service says about one set of trophies, rewritten on every sync. Keyed by the set,
// since one game can hold several (a collection) and the set comes before any match.
export const achievementSummary = sqliteTable(
  "achievement_summary",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    setId: text("set_id").notNull(),
    // The import item the set belongs to.
    externalId: text("external_id").notNull(),
    name: text().notNull(),
    platform: text().notNull(),
    earned: integer().notNull(),
    total: integer().notNull(),
    progress: integer().notNull(),
    platinum: integer({ mode: "boolean" }).notNull(),
    // What later questions about the set need to name it, and what tells when it changed.
    service: text().notNull().default("trophy"),
    version: text().notNull().default(""),
    hasGroups: integer("has_groups", { mode: "boolean" }).notNull().default(false),
    sourceUpdatedAt: text("source_updated_at"),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.setId] }),
    index("achievement_summary_item_idx").on(table.connectionId, table.externalId),
  ],
);

// The trophies of one set as everyone sees them: shared by the server, like `game`, so a second
// person with the same game costs no requests for them. Steam achievements will share these too.
export const achievementSet = sqliteTable(
  "achievement_set",
  {
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }).notNull(),
    setId: text("set_id").notNull(),
    service: text().notNull(),
    version: text().notNull(),
    hasGroups: integer("has_groups", { mode: "boolean" }).notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.setId] })],
);

// The game itself and each expansion that adds trophies to the set.
export const achievementGroup = sqliteTable(
  "achievement_group",
  {
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }).notNull(),
    setId: text("set_id").notNull(),
    groupId: text("group_id").notNull(),
    position: integer().notNull(),
    nameEn: text("name_en").notNull(),
    nameRu: text("name_ru").notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.setId, table.groupId] })],
);

export const achievement = sqliteTable(
  "achievement",
  {
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }).notNull(),
    setId: text("set_id").notNull(),
    achievementId: text("achievement_id").notNull(),
    // The service's own order, which follows the game.
    position: integer().notNull(),
    groupId: text("group_id"),
    // Platinum, gold, silver or bronze on PlayStation; Steam has no kinds.
    type: text(),
    hidden: integer({ mode: "boolean" }).notNull(),
    nameEn: text("name_en").notNull(),
    nameRu: text("name_ru").notNull(),
    detailEn: text("detail_en").notNull(),
    detailRu: text("detail_ru").notNull(),
    iconUrl: text("icon_url"),
    // A short hash of the icon's address, which the server serves the icon by.
    iconKey: text("icon_key"),
    // The share of all players who have it, the same for everyone.
    earnedRate: real("earned_rate"),
    // Gamerscore on Xbox, XP on Epic Games; the other services have no points.
    points: integer(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.setId, table.achievementId] }),
    index("achievement_icon_key_idx").on(table.iconKey),
  ],
);

export const achievementEarned = sqliteTable(
  "achievement_earned",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    setId: text("set_id").notNull(),
    achievementId: text("achievement_id").notNull(),
    earnedAt: integer("earned_at", { mode: "timestamp_ms" }),
  },
  (table) => [primaryKey({ columns: [table.connectionId, table.setId, table.achievementId] })],
);

// Where loading one person's list of a set stands. Apart from `achievement_summary`, which every
// sync rewrites, so that what was loaded is remembered between syncs.
export const achievementList = sqliteTable(
  "achievement_list",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    setId: text("set_id").notNull(),
    // `waiting`: the day's requests ran out, and the next night's sync queues it again.
    state: text({ enum: ["queued", "waiting", "ready", "failed"] }).notNull(),
    loadedAt: integer("loaded_at", { mode: "timestamp_ms" }),
    // The service's mark of change at the time of loading, compared with the latest one.
    loadedUpdatedAt: text("loaded_updated_at"),
  },
  (table) => [primaryKey({ columns: [table.connectionId, table.setId] })],
);

// Requests a provider made on one day of the server's calendar, for its daily ceiling.
export const providerUsage = sqliteTable(
  "provider_usage",
  {
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }).notNull(),
    date: text().notNull(),
    requests: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.date] })],
);

// One go at a game: where it was played, from when to when and how it ended. A game can have
// several, and the order is worked out from the dates rather than stored.
export const playthrough = sqliteTable(
  "playthrough",
  {
    id: text().primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => libraryEntry.id, { onDelete: "cascade" }),
    // A catalog platform slug, as in `game.platforms`.
    platform: text(),
    // The person's own calendar days, YYYY-MM-DD. An unknown start stays empty.
    startedOn: text("started_on"),
    finishedOn: text("finished_on"),
    result: text({ enum: ["playing", "completed", "dropped"] }).notNull(),
    note: text().notNull().default(""),
    // The day a status change opened or closed it, so that taking the change back the same day
    // can undo it. Cleared once the person edits the playthrough.
    autoOn: text("auto_on"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("playthrough_entry_idx").on(table.entryId)],
);

// What the person wrote about a day with a game, with or without the time it took.
export const diaryEntry = sqliteTable(
  "diary_entry",
  {
    id: text().primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => libraryEntry.id, { onDelete: "cascade" }),
    date: text().notNull(),
    minutes: integer(),
    platform: text(),
    text: text().notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("diary_entry_entry_date_idx").on(table.entryId, table.date)],
);

// Events of the diary that leave no other trace: adding a game, rating it, a status change
// that touched no playthrough, and new games from an import.
export const activity = sqliteTable(
  "activity",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Empty for an import, which is about many games at once.
    entryId: text("entry_id").references(() => libraryEntry.id, { onDelete: "cascade" }),
    kind: text({ enum: ["added", "rated", "status", "imported"] }).notNull(),
    date: text().notNull(),
    // The status for `added` and `status`, the rating for `rated`, the number of games for
    // `imported`.
    value: text().notNull(),
    provider: text({ enum: ["steam", "psn", "xbox", "epic"] }),
    at: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("activity_user_date_idx").on(table.userId, table.date),
    index("activity_entry_idx").on(table.entryId),
  ],
);

// A person's move from another server: where the latest one stands, for the settings screen.
export const dataImport = sqliteTable(
  "data_import",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text({ enum: ["running", "done", "failed"] }).notNull(),
    // Games of the file, and those already found in the catalog.
    total: integer().notNull(),
    done: integer().notNull().default(0),
    imported: integer().notNull().default(0),
    // Names of the games IGDB no longer knows, which stayed behind.
    missing: text({ mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    error: text(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("data_import_user_created_idx").on(table.userId, table.createdAt)],
);
