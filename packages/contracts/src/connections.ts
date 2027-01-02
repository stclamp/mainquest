import { oc } from "@orpc/contract";
import { z } from "zod";

const timestamp = z.iso.datetime();
const day = z.iso.date();
const empty = z.object({});
const connectionTarget = z.object({ id: z.string() });
const timeZone = z.string().min(1).max(100);

export const connectionStatusSchema = z.enum([
  "pending",
  "syncing",
  "ok",
  "private",
  "not_found",
  "unavailable",
  "no_key",
  "key_expired",
  "signed_out",
  "disconnected",
]);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const connectionProviderSchema = z.enum(["steam", "psn", "xbox", "epic"]);
export type ConnectionProvider = z.infer<typeof connectionProviderSchema>;

/** Services connected by a profile name; Epic Games takes the person's own sign-in instead. */
export const profileProviderSchema = connectionProviderSchema.exclude(["epic"]);
export type ProfileProvider = z.infer<typeof profileProviderSchema>;

/** Longer than any address a profile can have, short enough to keep junk out. */
export const PROFILE_INPUT_MAX_LENGTH = 200;

const connection = z.object({
  id: z.string(),
  status: connectionStatusSchema,
  profile: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  syncedAt: timestamp.nullable(),
  /** Games, not portions: what the person sees counting up while an import runs. */
  progress: z.object({ done: z.number().int(), total: z.number().int() }).nullable(),
  gameCount: z.number().int().nonnegative(),
  unmatchedCount: z.number().int().nonnegative(),
  firstSnapshotDate: day.nullable(),
  /** Set while a sync would come too soon after the last one: Sony bans accounts that ask often. */
  nextSyncAt: timestamp.nullable(),
  /** When the person last signed in to the service, for those that take their own sign-in. */
  signedInAt: timestamp.nullable(),
  /** The service turned off this way of signing in, so signing in again wouldn't help. */
  signInDisabled: z.boolean(),
});
export type ConnectionItem = z.infer<typeof connection>;

const card = z.object({
  provider: connectionProviderSchema,
  /** False while the admin hasn't set the service's key. */
  available: z.boolean(),
  connection: connection.nullable(),
});
export type ConnectionCard = z.infer<typeof card>;

export const connectInput = z.object({
  provider: profileProviderSchema,
  profile: z.string().trim().min(1).max(PROFILE_INPUT_MAX_LENGTH),
  timeZone: timeZone.optional(),
});

/** The text of Epic's page is a few hundred characters; this keeps junk out. */
export const EPIC_TEXT_MAX_LENGTH = 5000;

export const connectEpicInput = z.object({
  text: z.string().min(1).max(EPIC_TEXT_MAX_LENGTH),
  timeZone: timeZone.optional(),
});

const recentGame = z.object({
  gameId: z.string(),
  name: z.string(),
  coverUrl: z.string().nullable(),
  lastPlayedAt: timestamp,
  minutes: z.number().int().nonnegative(),
});
export type RecentGame = z.infer<typeof recentGame>;

/** Ten is far more than the hint shows, and enough to say how many more there are. */
export const RECENT_GAMES_LIMIT = 10;

/** Rows of a list of imported games per request, enough to fill a long screen. */
export const IMPORT_ITEMS_PAGE_SIZE = 100;

export const importItemStateSchema = z.enum(["unmatched", "hidden"]);
export type ImportItemState = z.infer<typeof importItemStateSchema>;

const importItem = z.object({
  id: z.string(),
  /** As the service wrote it, never translated or cleaned up. */
  name: z.string(),
  minutes: z.number().int().nonnegative(),
});
export type ImportItem = z.infer<typeof importItem>;

export const importItemsInput = z.object({
  connectionId: z.string(),
  state: importItemStateSchema,
  cursor: z.string().max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(IMPORT_ITEMS_PAGE_SIZE).default(IMPORT_ITEMS_PAGE_SIZE),
});

const itemTarget = z.object({ itemId: z.string() });

export const achievementLanguageSchema = z.enum(["en", "ru"]);

/**
 * Where one set's list stands for the person. `loading`: asked for, nothing to show yet.
 * `waiting`: the server's requests for the day ran out. `unavailable`: the connection can't
 * load anything now and nothing was loaded before.
 */
export const achievementListStateSchema = z.enum([
  "ready",
  "loading",
  "waiting",
  "failed",
  "unavailable",
]);
export type AchievementListState = z.infer<typeof achievementListStateSchema>;

const achievementItem = z.object({
  id: z.string(),
  // Platinum, gold, silver or bronze on PlayStation.
  type: z.enum(["platinum", "gold", "silver", "bronze"]).nullable(),
  hidden: z.boolean(),
  name: z.string(),
  detail: z.string(),
  iconUrl: z.string().nullable(),
  earned: z.boolean(),
  // Unknown for some trophies Sony synced long ago.
  earnedAt: timestamp.nullable(),
  // The share of all players who have it, in percent.
  rate: z.number().nullable(),
  // Gamerscore on Xbox, XP on Epic Games; null elsewhere.
  points: z.number().int().nullable(),
});
export type AchievementItem = z.infer<typeof achievementItem>;

const achievementGroup = z.object({
  id: z.string(),
  // Null for the game itself, which needs no heading.
  name: z.string().nullable(),
  achievements: z.array(achievementItem),
});
export type AchievementGroup = z.infer<typeof achievementGroup>;

const achievementSet = z.object({
  id: z.string(),
  provider: connectionProviderSchema,
  name: z.string(),
  platform: z.string(),
  earned: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  state: achievementListStateSchema,
  // A newer list is on its way while the loaded one is shown.
  refreshing: z.boolean(),
  groups: z.array(achievementGroup),
});
export type AchievementSet = z.infer<typeof achievementSet>;

export const connectionsContract = {
  list: oc
    .route({ method: "GET", path: "/connections" })
    .output(z.object({ cards: z.array(card), timeZone: z.string().nullable() })),
  connect: oc
    .route({ method: "POST", path: "/connections/connect" })
    .input(connectInput)
    .output(connection)
    .errors({
      INVALID_PROFILE: { status: 400 },
      NO_KEY: { status: 409 },
      ALREADY_CONNECTED: { status: 409 },
    }),
  /** Both the first sign-in to Epic Games and a new one after the old one ended. */
  connectEpic: oc
    .route({ method: "POST", path: "/connections/connect-epic" })
    .input(connectEpicInput)
    .output(connection)
    .errors({
      INVALID_TEXT: { status: 400 },
      NOT_SIGNED_IN: { status: 400 },
      CODE_EXPIRED: { status: 409 },
      OTHER_ACCOUNT: { status: 409, data: z.object({ name: z.string() }) },
      SIGN_IN_DISABLED: { status: 409 },
      EPIC_UNREACHABLE: { status: 502 },
    }),
  sync: oc
    .route({ method: "POST", path: "/connections/sync" })
    .input(connectionTarget)
    .output(connection)
    .errors({
      CONNECTION_NOT_FOUND: { status: 404 },
      NO_KEY: { status: 409 },
      TOO_SOON: { status: 429 },
    }),
  disconnect: oc
    .route({ method: "POST", path: "/connections/disconnect" })
    .input(connectionTarget)
    .output(empty)
    .errors({ CONNECTION_NOT_FOUND: { status: 404 } }),
  setTimeZone: oc
    .route({ method: "POST", path: "/connections/time-zone" })
    .input(z.object({ timeZone }))
    .output(empty)
    .errors({ INVALID_TIME_ZONE: { status: 400 } }),
  recentlyPlayed: oc
    .route({ method: "GET", path: "/connections/recently-played" })
    .output(z.object({ games: z.array(recentGame), more: z.number().int().nonnegative() })),
  dismissRecent: oc
    .route({ method: "POST", path: "/connections/recently-played/dismiss" })
    .input(z.object({ gameIds: z.array(z.string()).min(1).max(RECENT_GAMES_LIMIT) }))
    .output(empty),
  items: oc
    .route({ method: "GET", path: "/connections/items" })
    .input(importItemsInput)
    .output(
      z.object({
        items: z.array(importItem),
        nextCursor: z.string().nullable(),
        counts: z.object({
          unmatched: z.number().int().nonnegative(),
          hidden: z.number().int().nonnegative(),
        }),
      }),
    )
    .errors({ CONNECTION_NOT_FOUND: { status: 404 }, INVALID_CURSOR: { status: 400 } }),
  bind: oc
    .route({ method: "POST", path: "/connections/items/bind" })
    .input(itemTarget.extend({ gameId: z.string() }))
    .output(empty)
    .errors({ ITEM_NOT_FOUND: { status: 404 }, GAME_NOT_FOUND: { status: 404 } }),
  hide: oc
    .route({ method: "POST", path: "/connections/items/hide" })
    .input(itemTarget)
    .output(empty)
    .errors({ ITEM_NOT_FOUND: { status: 404 } }),
  unhide: oc
    .route({ method: "POST", path: "/connections/items/unhide" })
    .input(itemTarget)
    .output(empty)
    .errors({ ITEM_NOT_FOUND: { status: 404 } }),
  achievements: oc
    .route({ method: "GET", path: "/connections/achievements" })
    .input(z.object({ gameId: z.string(), language: achievementLanguageSchema }))
    .output(z.object({ sets: z.array(achievementSet) })),
};
