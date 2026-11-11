import { RECENT_GAMES_LIMIT } from "@mainquest/contracts";
import type {
  ConnectionCard,
  ConnectionItem,
  ImportItem,
  ImportItemState,
} from "@mainquest/contracts";
import {
  bindItem,
  countItemsByState,
  countMatchedGames,
  countMatchedPortion,
  deleteConnection,
  dismissRecentHints,
  findConnection,
  findConnectionByAccount,
  findFirstSnapshotDate,
  findLiveConnection,
  getUserSetting,
  insertConnection,
  isItemUnmatched,
  listConnectionsToSync,
  listItemsInState,
  listPendingItems,
  listRecentlyStarted,
  moveItem,
  saveOwnedGames,
  setItemMatched,
  setItemsUnmatched,
  setUserSetting,
  isRunLive,
  updateConnection,
  updateRun,
} from "@mainquest/db";
import type { ConnectionRow, ConnectionStatus, Db, ItemPosition } from "@mainquest/db";
import {
  chunk,
  isRecentlyPlayed,
  isTimeZone,
  localDate,
  parseSteamProfile,
  RECENT_PLAY_DAYS,
} from "@mainquest/domain";
import { createSteamClient } from "../../providers/steam.js";
import type { Pace } from "../../providers/steam.js";
import { avatarHash } from "../../providers/steam-avatars.js";
import type { AvatarStore } from "./avatars.js";
import type { Fetch } from "../../providers/key-check.js";
import type { KeyStore } from "../admin/keys.js";
import { imageUrl } from "../catalog/service.js";
import type { Catalog } from "../catalog/service.js";
import { PermanentJobError } from "../jobs/index.js";
import type { JobContext, Jobs } from "../jobs/index.js";
import type { Library } from "../library/service.js";

/** Games per matching job: small enough that a restart repeats little work. */
export const MATCH_PORTION = 100;

// These need the person to do something first, so the nightly sync leaves them alone.
const WAITING_FOR_PERSON: ConnectionStatus[] = ["private", "not_found", "disconnected"];

// After the queue's own cleanup is scheduled, and while hardly anyone plays.
export const NIGHTLY_SYNC_TIME = { hour: 4, minute: 0 };

const DAY_MS = 24 * 60 * 60_000;

const encodeCursor = ({ key, id }: ItemPosition) =>
  Buffer.from(JSON.stringify([key, id])).toString("base64url");

function decodeCursor(cursor: string): ItemPosition | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (!Array.isArray(parsed)) return undefined;
    const [key, id] = parsed as unknown[];
    return typeof key === "string" && typeof id === "string" ? { key, id } : undefined;
  } catch {
    return undefined;
  }
}

interface ConnectionsOptions {
  db: Db;
  keys: KeyStore;
  catalog: Pick<
    Catalog,
    "hasGame" | "isConfigured" | "knownSteamApps" | "matchSteamApps" | "matchTitle"
  >;
  library: Pick<Library, "addImported">;
  jobs: Pick<Jobs, "enqueue">;
  avatars: AvatarStore;
  fetch: Fetch;
  now?: () => Date;
  /** The zone of people who haven't told the server theirs yet. */
  serverTimeZone?: string;
  steamPace?: Pace | undefined;
}

export function createConnections({
  db,
  keys,
  catalog,
  library,
  jobs,
  avatars,
  fetch,
  now = () => new Date(),
  serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  steamPace,
}: ConnectionsOptions) {
  const steam = createSteamClient(fetch, steamPace);

  const timeZoneOf = (userId: string) => getUserSetting(db, userId).timeZone ?? serverTimeZone;

  /** The hash in Steam's address changes with the picture, so it makes a cache-safe version. */
  function avatarUrlOf(row: ConnectionRow): string | null {
    const hash = row.avatarUrl === null ? undefined : avatarHash(row.avatarUrl);
    return hash === undefined ? null : `/api/connections/avatar/${row.id}?v=${hash}`;
  }

  function toItem(userId: string, row: ConnectionRow): ConnectionItem {
    const counts = countItemsByState(db, userId, row.id);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const running = row.status === "pending" || row.status === "syncing";
    return {
      id: row.id,
      status: row.status,
      profile: row.profileInput,
      displayName: row.displayName,
      avatarUrl: avatarUrlOf(row),
      syncedAt: row.syncedAt?.toISOString() ?? null,
      // Counted in games rather than portions of work: that is what the person can check.
      progress: running ? { done: total - (counts.pending ?? 0), total } : null,
      gameCount: countMatchedGames(db, userId, row.id),
      unmatchedCount: counts.unmatched ?? 0,
      firstSnapshotDate: findFirstSnapshotDate(db, userId, row.id),
    };
  }

  function queueSync(userId: string, connectionId: string): void {
    jobs.enqueue(
      "library.sync",
      { userId, connectionId },
      { userId, dedupeKey: `sync:${connectionId}` },
    );
  }

  /**
   * A connection made afresh always gets a sync of its own. A sync of the same row still
   * running from before the person disconnected writes nothing, so this one must not be
   * folded into it.
   */
  function queueFirstSync(userId: string, connectionId: string): void {
    jobs.enqueue("library.sync", { userId, connectionId }, { userId });
  }

  function saveTimeZone(userId: string, timeZone: string | undefined): void {
    if (timeZone === undefined || !isTimeZone(timeZone)) return;
    if (getUserSetting(db, userId).timeZone !== timeZone) setUserSetting(db, userId, { timeZone });
  }

  /** Marks the run finished once its last portion of matching is done. */
  function finishPortion(userId: string, connectionId: string, runId: string): void {
    const run = countMatchedPortion(db, userId, connectionId, runId);
    if (run && run.runDone >= run.runTotal) {
      updateRun(db, userId, connectionId, runId, {
        status: "ok",
        statusDetail: null,
        syncedAt: now(),
      });
    }
  }

  /** Records why the sync can't go on without the person, and stops it without retries. */
  function stop(
    row: ConnectionRow,
    runId: string,
    status: ConnectionStatus,
    message: string,
  ): never {
    updateRun(db, row.userId, row.id, runId, { status, statusDetail: null });
    throw new PermanentJobError(message);
  }

  /**
   * The row that holds the account once its number is known. A custom name may lead to an
   * account connected before: that row keeps the history, so the sync carries on there and
   * the row made for the name goes.
   */
  async function resolveAccount(
    row: ConnectionRow,
    apiKey: string,
    signal: AbortSignal,
    runId: string,
  ): Promise<(ConnectionRow & { externalId: string }) | undefined> {
    if (row.externalId !== null) return { ...row, externalId: row.externalId };

    const profile = parseSteamProfile(row.profileInput);
    if (!profile) return stop(row, runId, "not_found", "The profile address is not valid");
    const steamId =
      profile.kind === "id"
        ? profile.steamId
        : await steam.resolveVanity(apiKey, profile.name, signal);
    if (steamId === undefined) {
      return stop(row, runId, "not_found", "No Steam profile has this name");
    }

    const earlier = findConnectionByAccount(db, row.userId, "steam", steamId);
    if (!earlier || earlier.id === row.id) {
      if (!updateRun(db, row.userId, row.id, runId, { externalId: steamId })) return undefined;
      return { ...row, externalId: steamId };
    }
    // Disconnected while Steam was asked: there is nothing left to carry on with.
    const current = findConnection(db, row.userId, row.id);
    if (current?.runId !== runId || current.status === "disconnected") return undefined;
    deleteConnection(db, row.userId, row.id);
    updateConnection(db, row.userId, earlier.id, {
      profileInput: row.profileInput,
      status: "syncing",
      statusDetail: null,
      runId,
      runTotal: 0,
      runDone: 0,
    });
    return { ...earlier, externalId: steamId };
  }

  async function importGames(
    account: ConnectionRow & { externalId: string },
    apiKey: string,
    signal: AbortSignal,
    runId: string,
  ) {
    const { userId, id } = account;

    const player = await steam.player(apiKey, account.externalId, signal);
    if (!player) stop(account, runId, "not_found", "Steam has no such account");
    updateRun(db, userId, id, runId, { displayName: player.name });
    // Only recorded once the picture is here, so the card never points at a missing file.
    if (
      player.avatarUrl !== null &&
      player.avatarUrl !== account.avatarUrl &&
      isRunLive(db, userId, id, runId)
    ) {
      if (await avatars.save(id, player.avatarUrl)) {
        updateRun(db, userId, id, runId, { avatarUrl: player.avatarUrl });
      }
    }

    const owned = await steam.ownedGames(apiKey, account.externalId, signal);
    if (owned === undefined) stop(account, runId, "private", "The profile hides its game details");

    const pending = saveOwnedGames(
      db,
      userId,
      id,
      runId,
      owned.map(({ appId, ...game }) => ({ externalId: appId, ...game })),
      localDate(now(), timeZoneOf(userId)),
    );
    const portions = chunk(pending, MATCH_PORTION);
    if (portions.length === 0) {
      updateRun(db, userId, id, runId, { status: "ok", statusDetail: null, syncedAt: now() });
      return;
    }
    if (!updateRun(db, userId, id, runId, { runTotal: portions.length, runDone: 0 })) return;
    portions.forEach((itemIds, index) => {
      jobs.enqueue(
        "library.match",
        { userId, connectionId: id, runId, itemIds },
        // Unique to the run: an earlier run's portion still waiting must not swallow this one.
        { userId, dedupeKey: `match:${id}:${runId}:${String(index)}` },
      );
    });
  }

  async function sync(
    { userId, connectionId }: { userId: string; connectionId: string },
    job: JobContext,
  ): Promise<void> {
    const found = findConnection(db, userId, connectionId);
    // Disconnected while the job waited, or folded into an earlier row of the same account.
    if (!found || found.status === "disconnected") return;

    const apiKey = keys.steam();
    if (apiKey === undefined) {
      updateConnection(db, userId, found.id, { status: "no_key", statusDetail: null });
      throw new PermanentJobError("The Steam key is not set");
    }

    const runId = job.id;
    const row = updateConnection(db, userId, found.id, {
      status: "syncing",
      runId,
      runTotal: 0,
      runDone: 0,
    });
    if (!row) return;
    let account: ConnectionRow = row;
    try {
      const resolved = await resolveAccount(row, apiKey, job.signal, runId);
      if (!resolved) return;
      account = resolved;
      await importGames(resolved, apiKey, job.signal, runId);
    } catch (error) {
      if (!(error instanceof PermanentJobError) && !job.signal.aborted) {
        // Kept until the next attempt or the next night, so the person knows it isn't them.
        updateRun(db, userId, account.id, runId, { status: "unavailable" });
      }
      throw error;
    }
  }

  async function match(
    payload: { userId: string; connectionId: string; runId: string; itemIds: string[] },
    job: JobContext,
  ): Promise<void> {
    const { userId, connectionId, runId } = payload;
    try {
      await matchPortion(payload, job);
    } catch (error) {
      // A portion given up for good still ends its part of the run, or the import would show
      // as running until the next night. Its games stay waiting for the next sync.
      if (job.attempt >= job.maxAttempts && !job.signal.aborted) {
        finishPortion(userId, connectionId, runId);
      }
      throw error;
    }
    finishPortion(userId, connectionId, runId);
    // Otherwise each cover waits for its first showing, and a big import opens on a wall of
    // placeholders. Folded into one job per person, which takes the covers in the list's order.
    jobs.enqueue("library.covers", { userId }, { userId, dedupeKey: `covers:${userId}` });
  }

  async function matchPortion(
    {
      userId,
      connectionId,
      runId,
      itemIds,
    }: { userId: string; connectionId: string; runId: string; itemIds: string[] },
    job: JobContext,
  ): Promise<void> {
    // Checked again after every wait on IGDB: a disconnect meanwhile ends the run's writes.
    const live = () => isRunLive(db, userId, connectionId, runId);
    if (!live()) return;
    const pending = listPendingItems(db, userId, connectionId, itemIds);
    const bind = (itemId: string, gameId: string, by: "steam_id" | "title") => {
      if (!live()) return;
      library.addImported(userId, gameId);
      setItemMatched(db, userId, itemId, gameId, by);
    };

    // What this server already knows needs no question to IGDB.
    const known = catalog.knownSteamApps(pending.map(({ externalId }) => externalId));
    const rest = pending.filter((item) => {
      const gameId = known.get(item.externalId);
      if (gameId !== undefined) bind(item.id, gameId, "steam_id");
      return gameId === undefined;
    });

    // Without catalog keys the rest wait for the next sync rather than being given up on.
    if (rest.length > 0 && catalog.isConfigured()) {
      const linked = await catalog.matchSteamApps(
        rest.map(({ externalId }) => externalId),
        job.signal,
      );
      const unmatched: string[] = [];
      for (const item of rest) {
        // Disconnected meanwhile: the rest would only cost IGDB requests for nothing.
        if (!live()) return;
        const gameId =
          linked.get(item.externalId) ?? (await catalog.matchTitle(item.name, job.signal));
        if (gameId === undefined) unmatched.push(item.id);
        else bind(item.id, gameId, linked.has(item.externalId) ? "steam_id" : "title");
      }
      if (live()) setItemsUnmatched(db, userId, unmatched);
    }
  }

  function syncAll(): void {
    // A missing key gets fixed by the admin, not the person, so those come back on their own.
    const skip: ConnectionStatus[] =
      keys.steam() === undefined ? [...WAITING_FOR_PERSON, "no_key"] : WAITING_FOR_PERSON;
    for (const { id, userId } of listConnectionsToSync(db, skip)) queueSync(userId, id);
  }

  return {
    /** The picture of the person's own connection only. */
    async avatar(userId: string, id: string): Promise<Buffer | undefined> {
      const row = findConnection(db, userId, id);
      return row?.avatarUrl ? avatars.read(id) : undefined;
    },

    list(userId: string): { cards: ConnectionCard[]; timeZone: string | null } {
      const live = findLiveConnection(db, userId, "steam");
      return {
        cards: [
          {
            provider: "steam",
            available: keys.steam() !== undefined,
            connection: live ? toItem(userId, live) : null,
          },
        ],
        timeZone: getUserSetting(db, userId).timeZone,
      };
    },

    connect(userId: string, input: string, timeZone: string | undefined) {
      const profile = parseSteamProfile(input);
      if (!profile) return "invalid-profile" as const;
      if (keys.steam() === undefined) return "no-key" as const;
      const live = findLiveConnection(db, userId, "steam");
      // A profile that wasn't found is a typo to correct, not an account to keep.
      if (live?.status === "not_found") {
        updateConnection(db, userId, live.id, { status: "disconnected" });
      } else if (live) {
        return "already-connected" as const;
      }
      saveTimeZone(userId, timeZone);

      const profileInput = input.trim();
      const earlier =
        profile.kind === "id"
          ? findConnectionByAccount(db, userId, "steam", profile.steamId)
          : undefined;
      const row = earlier
        ? updateConnection(db, userId, earlier.id, {
            status: "pending",
            statusDetail: null,
            profileInput,
          })
        : insertConnection(
            db,
            userId,
            {
              provider: "steam",
              externalId: profile.kind === "id" ? profile.steamId : null,
              profileInput,
            },
            now(),
          );
      if (!row) return "invalid-profile" as const;
      queueFirstSync(userId, row.id);
      return toItem(userId, row);
    },

    /** "Sync now", and "check again" for a profile that was hidden or not found. */
    requestSync(userId: string, id: string) {
      const row = findConnection(db, userId, id);
      if (!row || row.status === "disconnected") return "not-found" as const;
      if (keys.steam() === undefined) return "no-key" as const;
      queueSync(userId, id);
      // Shown as starting at once, so the screen watches until the sync is through.
      const running = row.status === "pending" || row.status === "syncing";
      const queued = running
        ? row
        : (updateConnection(db, userId, id, { status: "pending", statusDetail: null }) ?? row);
      return toItem(userId, queued);
    },

    disconnect(userId: string, id: string): boolean {
      const row = findConnection(db, userId, id);
      if (!row || row.status === "disconnected") return false;
      updateConnection(db, userId, id, {
        // Ends the run: whatever of it is still queued or waiting on Steam writes nothing.
        status: "disconnected",
        statusDetail: null,
        runId: null,
      });
      return true;
    },

    setTimeZone(userId: string, timeZone: string): boolean {
      if (!isTimeZone(timeZone)) return false;
      saveTimeZone(userId, timeZone);
      return true;
    },

    recentlyPlayed(userId: string) {
      const time = now();
      const seen = new Set<string>();
      const games = listRecentlyStarted(
        db,
        userId,
        new Date(time.getTime() - RECENT_PLAY_DAYS * DAY_MS),
      )
        .filter((game) => {
          // A game can come from two accounts; the latest launch speaks for it.
          if (seen.has(game.gameId)) return false;
          seen.add(game.gameId);
          return isRecentlyPlayed(game, time);
        })
        .flatMap(({ gameId, name, coverImageId, lastPlayedAt, minutes }) =>
          lastPlayedAt === null
            ? []
            : [
                {
                  gameId,
                  name,
                  coverUrl: imageUrl("covers", coverImageId),
                  lastPlayedAt: lastPlayedAt.toISOString(),
                  minutes,
                },
              ],
        );
      const shown = games.slice(0, RECENT_GAMES_LIMIT);
      return { games: shown, more: games.length - shown.length };
    },

    dismissRecent(userId: string, gameIds: string[]): void {
      dismissRecentHints(db, userId, gameIds, now());
    },

    /** Answers `undefined` for someone else's connection, and the string for a bad cursor. */
    items(
      userId: string,
      {
        connectionId,
        state,
        cursor,
        limit,
      }: {
        connectionId: string;
        state: ImportItemState;
        cursor?: string | undefined;
        limit: number;
      },
    ) {
      if (!findConnection(db, userId, connectionId)) return "not-found" as const;
      const after = cursor === undefined ? undefined : decodeCursor(cursor);
      if (cursor !== undefined && after === undefined) return "invalid-cursor" as const;

      // One extra row tells whether there is anything after this page.
      const rows = listItemsInState(db, userId, connectionId, state, after, limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const counts = countItemsByState(db, userId, connectionId);
      return {
        items: page.map(({ id, name, minutes }): ImportItem => ({ id, name, minutes })),
        nextCursor:
          rows.length > limit && last ? encodeCursor({ key: last.sortKey, id: last.id }) : null,
        counts: { unmatched: counts.unmatched ?? 0, hidden: counts.hidden ?? 0 },
      };
    },

    /**
     * Links a game nothing was found for to the one the person picked. Only for this person:
     * a guess by one person isn't IGDB's word, so other imports of the app stay as they are.
     */
    bind(userId: string, itemId: string, gameId: string) {
      if (!isItemUnmatched(db, userId, itemId)) return "item-not-found" as const;
      if (!catalog.hasGame(gameId)) return "game-not-found" as const;
      library.addImported(userId, gameId);
      bindItem(db, userId, itemId, gameId);
      return "ok" as const;
    },

    hide(userId: string, itemId: string): boolean {
      return moveItem(db, userId, itemId, "unmatched", "hidden");
    },

    unhide(userId: string, itemId: string): boolean {
      return moveItem(db, userId, itemId, "hidden", "unmatched");
    },

    sync,
    match,
    syncAll,
  };
}

export type Connections = ReturnType<typeof createConnections>;
