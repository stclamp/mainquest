import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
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
    provider: text({ enum: ["igdb", "steam", "psn"] }).notNull(),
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
