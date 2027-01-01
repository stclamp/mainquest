import { RECENT_GAMES_LIMIT } from "@mainquest/contracts";
import type {
  ConnectionCard,
  ConnectionItem,
  ConnectionProvider,
  ImportItem,
  ImportItemState,
  JobPayload,
  ProfileProvider,
} from "@mainquest/contracts";
import {
  addSkippedItems,
  addUsage,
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
  inTransaction,
  isItemUnmatched,
  listAchievementsChecked,
  listConnectionsToSync,
  listImportItems,
  listItemsInState,
  listPendingItems,
  listRecentlyStarted,
  listSummaryCounts,
  listTrophySetOwners,
  listTrophySummaries,
  markAchievementsChecked,
  moveItem,
  replaceCredentials,
  saveOwnedGames,
  saveTrophySummaries,
  setItemMatched,
  setItemStoreId,
  setItemsUnmatched,
  setUserSetting,
  signOutConnection,
  isRunLive,
  updateConnection,
  updateRun,
} from "@mainquest/db";
import type {
  ConnectionRow,
  ConnectionStatus,
  Db,
  ItemPosition,
  MatchedBy,
  OwnedGame,
  TrophySummary,
} from "@mainquest/db";
import {
  chunk,
  conceptItemId,
  epicSetOwner,
  epicSummaryKey,
  isEpicGame,
  importableTitles,
  isXbox360Title,
  isRecentlyPlayed,
  isTimeZone,
  localDate,
  mergePsnLibrary,
  nextPsnSyncAt,
  parseEpicSignIn,
  parseEpicSummaryKey,
  parseGamertag,
  parsePsnId,
  parseSteamProfile,
  playedSinceSync,
  PSN_SYNC_SLACK_MS,
  RECENT_PLAY_DAYS,
  snapshotDay,
  startedSince,
  trackChanges,
  xboxSummaryKey,
} from "@mainquest/domain";
import type { EpicCatalogItem } from "@mainquest/domain";
import {
  createEpicClient,
  EpicCodeError,
  EpicError,
  EpicRateLimitError,
  EpicSignInError,
} from "../../providers/epic.js";
import type { EpicAccount, EpicLibraryRecord, EpicSession } from "../../providers/epic.js";
import {
  createPsnClient,
  PsnPrivateError,
  PsnTokenError,
  TITLES_PER_SET_QUERY,
} from "../../providers/psn.js";
import { createSteamClient, SteamError } from "../../providers/steam.js";
import {
  createXboxClient,
  TITLES_PER_STATS_QUERY,
  XboxRateLimitError,
  XboxSignInError,
} from "../../providers/xbox.js";
import type { XboxClient } from "../../providers/xbox.js";
import type { Pace, SteamOwnedGame } from "../../providers/steam.js";
import { avatarVersion } from "../../providers/avatars.js";
import type { AvatarStore } from "./avatars.js";
import { createAchievements, EPIC_LIST_VERSION } from "./achievements.js";
import { KEY_CHECK_TIMEOUT_MS } from "../../providers/key-check.js";
import type { Fetch } from "../../providers/key-check.js";
import type { KeyStore } from "../admin/keys.js";
import { imageUrl } from "../catalog/service.js";
import type { Catalog } from "../catalog/service.js";
import { DeferJobError, PermanentJobError } from "../jobs/index.js";
import type { JobContext, Jobs } from "../jobs/index.js";
import type { Library } from "../library/service.js";
import { createXboxSignIn } from "./xbox-sign-in.js";

/** Games per matching job: small enough that a restart repeats little work. */
export const MATCH_PORTION = 100;
/** Each game of Epic's costs a request of its own, spaced out from the next. */
export const EPIC_MATCH_PORTION = 25;

// These need the person to do something first, so the nightly sync leaves them alone.
const WAITING_FOR_PERSON: ConnectionStatus[] = [
  "private",
  "not_found",
  "signed_out",
  "disconnected",
];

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
    "hasGame" | "isConfigured" | "knownExternalIds" | "matchExternalIds" | "matchTitle"
  >;
  library: Pick<Library, "addImported" | "countImported">;
  jobs: Pick<Jobs, "enqueue">;
  avatars: AvatarStore;
  fetch: Fetch;
  now?: () => Date;
  /** The zone of people who haven't told the server theirs yet. */
  serverTimeZone?: string;
  steamPace?: Pace | undefined;
  psnPace?: Pace | undefined;
  psnDailyRequests?: number | undefined;
  xboxPace?: Pace | undefined;
  xboxDailyRequests?: number | undefined;
  epicPace?: Pace | undefined;
  epicDailyRequests?: number | undefined;
}

const PROVIDERS: ConnectionProvider[] = ["steam", "psn", "xbox", "epic"];

/** Services that ban accounts asking too often: a connection syncs once a day at most. */
const isDailyLimited = (provider: ConnectionProvider) => provider !== "steam";

const STUCK = Symbol("stuck");
// More than a few odd games, and few enough not to wait minutes for a service that is down.
const STUCK_IN_ROW_LIMIT = 10;

const CONCEPT_PREFIX = conceptItemId("");

/** The store ID IGDB knows an item by, or undefined for one only the title can match. */
function storeId(
  provider: ConnectionProvider,
  { externalId, storeId: stored }: { externalId: string; storeId: string | null },
): string | undefined {
  if (provider === "steam") return externalId;
  if (provider === "xbox" || provider === "epic") return stored ?? undefined;
  return externalId.startsWith(CONCEPT_PREFIX)
    ? externalId.slice(CONCEPT_PREFIX.length)
    : undefined;
}

const MATCHED_BY_STORE: Record<ConnectionProvider, MatchedBy> = {
  steam: "steam_id",
  psn: "psn_id",
  xbox: "xbox_id",
  epic: "epic_id",
};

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
  psnPace,
  psnDailyRequests,
  xboxPace,
  xboxDailyRequests,
  epicPace,
  epicDailyRequests,
}: ConnectionsOptions) {
  const steam = createSteamClient(fetch, steamPace);
  // Every request to Sony counts towards the server's daily ceiling, whichever job makes it.
  const psn = createPsnClient(
    fetch,
    psnPace,
    () => now().getTime(),
    () => {
      addUsage(db, "psn", localDate(now(), serverTimeZone));
    },
  );
  // Microsoft's requests count the same way, against a ceiling of their own.
  const xbox: XboxClient = createXboxClient(
    fetch,
    keys.xboxSession,
    xboxPace,
    () => now().getTime(),
    () => {
      addUsage(db, "xbox", localDate(now(), serverTimeZone));
    },
  );
  // So do Epic's, which has a ceiling of its own.
  const epic = createEpicClient(
    fetch,
    epicPace,
    () => now().getTime(),
    () => {
      addUsage(db, "epic", localDate(now(), serverTimeZone));
    },
  );
  /**
   * What Epic's catalog told during a sync, by connection, until the sync writes it down: an
   * attempt after a failure then asks only about the rest. Games are only written together with
   * their hours, as one without them would look like a game never played.
   */
  const epicCatalog = new Map<string, Map<string, EpicCatalogItem>>();
  const achievements = createAchievements({
    db,
    psn,
    steam,
    xbox,
    epic,
    asEpicUser,
    keys,
    jobs,
    now,
    serverTimeZone,
    dailyRequests: psnDailyRequests,
    xboxDailyRequests,
    epicDailyRequests,
  });

  /** A refused Xbox sign-in still counts: the cards then say the admin has to sign in again. */
  const isAvailable = (provider: ConnectionProvider) => {
    // Each person signs in to Epic Games themselves, so there is nothing for the admin to set.
    if (provider === "epic") return true;
    if (provider === "steam") return keys.steam() !== undefined;
    if (provider === "psn") return keys.psn() !== undefined;
    return keys.xbox() !== undefined || keys.xboxRefusal() !== undefined;
  };

  /** Sony turned the admin's token down, which stops every PlayStation sync until a new one. */
  const isPsnRefused = () => keys.psnToken(now())?.refused ?? false;
  const isXboxRefused = () => keys.xboxRefusal() !== undefined;
  /** The admin's side was turned down: every connection of the service waits for them. */
  const isRefused = (provider: ConnectionProvider) =>
    provider === "psn" ? isPsnRefused() : provider === "xbox" ? isXboxRefused() : false;

  function parseProfile(provider: ProfileProvider, input: string) {
    if (provider === "steam") return parseSteamProfile(input);
    return provider === "psn" ? parsePsnId(input) : parseGamertag(input);
  }

  const timeZoneOf = (userId: string) => getUserSetting(db, userId).timeZone ?? serverTimeZone;

  /** A new picture has a new address, so its version makes a cache-safe link. */
  function avatarUrlOf(row: ConnectionRow): string | null {
    const hash = row.avatarUrl === null ? undefined : avatarVersion(row.avatarUrl);
    return hash === undefined ? null : `/api/connections/avatar/${row.id}?v=${hash}`;
  }

  /**
   * A refused token shows on every PlayStation connection at once, and a new token clears it
   * from all of them, though only the sync that met the refusal recorded it.
   */
  function shownStatus(row: ConnectionRow): ConnectionStatus {
    if (row.provider === "steam" || row.status === "disconnected") return row.status;
    if (isRefused(row.provider)) return "key_expired";
    return row.status === "key_expired" ? "ok" : row.status;
  }

  /** When "sync now" opens again; Steam never has to wait. */
  function nextSyncOf(row: ConnectionRow): Date | undefined {
    if (!isDailyLimited(row.provider) || row.status !== "ok") return undefined;
    return nextPsnSyncAt(row.syncedAt, now());
  }

  function toItem(userId: string, row: ConnectionRow): ConnectionItem {
    const counts = countItemsByState(db, userId, row.id);
    const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
    // What turned out to be no game at all isn't part of the import the person sees.
    const total = all - (counts.skipped ?? 0);
    const running = row.status === "pending" || row.status === "syncing";
    // Epic's games come in one by one while the catalog is asked about them: until they all have,
    // there is no total to count towards.
    const listing = row.provider === "epic" && row.runTotal === 0;
    return {
      id: row.id,
      status: shownStatus(row),
      profile: row.profileInput,
      displayName: row.displayName,
      avatarUrl: avatarUrlOf(row),
      syncedAt: row.syncedAt?.toISOString() ?? null,
      // Counted in games rather than portions of work: that is what the person can check.
      progress: !running
        ? null
        : listing
          ? { done: 0, total: 0 }
          : { done: total - (counts.pending ?? 0), total },
      gameCount: countMatchedGames(db, userId, row.id),
      unmatchedCount: counts.unmatched ?? 0,
      firstSnapshotDate: findFirstSnapshotDate(db, userId, row.id),
      nextSyncAt: nextSyncOf(row)?.toISOString() ?? null,
      signedInAt: row.signedInAt?.toISOString() ?? null,
      signInDisabled: row.status === "signed_out" && row.statusDetail === "client_disabled",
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
    if (run && run.runDone >= run.runTotal) finishRun(userId, connectionId, runId);
  }

  /** Ends a run that went well, and then loads the achievement lists that changed. */
  function finishRun(userId: string, connectionId: string, runId: string): void {
    const done = updateRun(db, userId, connectionId, runId, {
      status: "ok",
      statusDetail: null,
      syncedAt: finishedAt(userId, connectionId),
    });
    if (done) achievements.queueChanged(userId, connectionId);
  }

  /**
   * PlayStation keeps the moment its lists came, which its daily limit counts from: counted from
   * the end, a run that took minutes would push the next night's run past its turn.
   */
  function finishedAt(userId: string, connectionId: string): Date {
    const row = findConnection(db, userId, connectionId);
    return row && isDailyLimited(row.provider) ? (row.runStartedAt ?? now()) : now();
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

  async function resolveSteamAccount(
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
    return settleAccount(row, steamId, runId);
  }

  /**
   * The row that holds the account once its number is known. A name may lead to an account
   * connected before: that row keeps the history, so the sync carries on there and the row
   * made for the name goes.
   */
  function settleAccount(
    row: ConnectionRow,
    accountId: string,
    runId: string,
  ): (ConnectionRow & { externalId: string }) | undefined {
    if (row.externalId === accountId) return { ...row, externalId: accountId };
    const earlier = findConnectionByAccount(db, row.userId, row.provider, accountId);
    if (!earlier || earlier.id === row.id) {
      if (!updateRun(db, row.userId, row.id, runId, { externalId: accountId })) return undefined;
      return { ...row, externalId: accountId };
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
      runStartedAt: row.runStartedAt,
    });
    return { ...earlier, externalId: accountId };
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
    await savePlayer(account, runId, player.name, player.avatarUrl);

    const owned = await steam.ownedGames(apiKey, account.externalId, signal);
    if (owned === undefined) stop(account, runId, "private", "The profile hides its game details");

    const pending = saveOwnedGames(
      db,
      userId,
      id,
      runId,
      owned.map(({ appId, ...game }) => ({ externalId: appId, ...game })),
      snapshotDay(now(), timeZoneOf(userId)),
      now(),
      startedSince,
      trackChanges,
    );
    await saveAchievements(account, apiKey, owned, signal, runId);
    queuePortions(account, runId, pending);
  }

  /**
   * Every game is asked about each time, so a total stays right after a developer adds
   * achievements to a game not played since. The hours matter more: a failure here keeps the
   * sync going and the summaries as they were.
   */
  async function saveAchievements(
    account: ConnectionRow & { externalId: string },
    apiKey: string,
    owned: SteamOwnedGame[],
    signal: AbortSignal,
    runId: string,
  ): Promise<void> {
    let summaries;
    try {
      summaries = await steam.achievementSummaries(
        apiKey,
        account.externalId,
        owned.map(({ appId }) => appId),
        signal,
      );
    } catch (error) {
      if (signal.aborted || !(error instanceof SteamError)) throw error;
      console.error(`Steam achievements could not be read: ${error.reason}`);
      return;
    }
    const names = new Map(owned.map(({ appId, name }) => [appId, name]));
    saveTrophySummaries(
      db,
      account.userId,
      account.id,
      runId,
      summaries.map(({ appId, earned, total }) => ({
        setId: appId,
        externalId: appId,
        name: names.get(appId) ?? `App ${appId}`,
        platform: "",
        earned,
        total,
        progress: Math.floor((earned * 100) / total),
        platinum: false,
        // Steam tells no moment a game's achievements changed, but the counts change with them.
        version: String(total),
        sourceUpdatedAt: `${String(earned)}/${String(total)}`,
      })),
    );
  }

  async function savePlayer(
    account: ConnectionRow,
    runId: string,
    name: string | null,
    avatarUrl: string | null,
  ): Promise<void> {
    const { userId, id } = account;
    updateRun(db, userId, id, runId, { displayName: name });
    // Only recorded once the picture is here, so the card never points at a missing file.
    if (avatarUrl !== null && avatarUrl !== account.avatarUrl && isRunLive(db, userId, id, runId)) {
      if (await avatars.save(id, avatarUrl)) {
        updateRun(db, userId, id, runId, { avatarUrl });
      }
    }
  }

  function queuePortions(
    account: ConnectionRow,
    runId: string,
    pending: string[],
    /** Where to look for the store ID of the items still without one, by item. */
    namespaces?: Map<string, string>,
  ): void {
    const { userId, id } = account;
    const portions = chunk(pending, namespaces ? EPIC_MATCH_PORTION : MATCH_PORTION);
    if (portions.length === 0) {
      finishRun(userId, id, runId);
      return;
    }
    if (!updateRun(db, userId, id, runId, { runTotal: portions.length, runDone: 0 })) return;
    portions.forEach((itemIds, index) => {
      jobs.enqueue(
        "library.match",
        {
          userId,
          connectionId: id,
          runId,
          itemIds,
          ...(namespaces && {
            namespaces: Object.fromEntries(
              itemIds.flatMap((itemId) => {
                const namespace = namespaces.get(itemId);
                return namespace === undefined ? [] : [[itemId, namespace]];
              }),
            ),
          }),
        },
        // Unique to the run: an earlier run's portion still waiting must not swallow this one.
        { userId, dedupeKey: `match:${id}:${runId}:${String(index)}` },
      );
    });
  }

  /**
   * The sets of trophies Sony links to games not asked about before. Each question covers a few
   * games and costs a request, so a game once asked about isn't asked about again.
   */
  async function linkTrophySets(
    account: ConnectionRow & { externalId: string },
    npsso: string,
    titles: { titleId: string; conceptId: string }[],
    signal: AbortSignal,
  ): Promise<{ owners: Map<string, string>; checked: string[] }> {
    const owners = listTrophySetOwners(db, account.userId, account.id);
    const known = listAchievementsChecked(db, account.userId, account.id);
    const fresh = titles.filter(({ conceptId }) => !known.has(conceptItemId(conceptId)));
    for (const batch of chunk(fresh, TITLES_PER_SET_QUERY)) {
      const sets = await psn.setsOfTitles(
        npsso,
        account.externalId,
        batch.map(({ titleId }) => titleId),
        signal,
      );
      for (const { titleId, conceptId } of batch) {
        for (const setId of sets.get(titleId) ?? []) owners.set(setId, conceptItemId(conceptId));
      }
    }
    return {
      owners,
      checked: [...new Set(fresh.map(({ conceptId }) => conceptItemId(conceptId)))],
    };
  }

  /** The row of the account behind the Online ID, with the name and picture brought up to date. */
  async function resolvePsnAccount(
    row: ConnectionRow,
    npsso: string,
    signal: AbortSignal,
    runId: string,
  ): Promise<(ConnectionRow & { externalId: string }) | undefined> {
    const profile = await psn.profile(npsso, row.profileInput, signal);
    if (!profile) return stop(row, runId, "not_found", "No PSN account has this Online ID");
    const account = settleAccount(row, profile.accountId, runId);
    if (account) await savePlayer(account, runId, profile.onlineId, profile.avatarUrl);
    return account;
  }

  async function importPsnGames(
    account: ConnectionRow & { externalId: string },
    npsso: string,
    signal: AbortSignal,
    runId: string,
  ): Promise<void> {
    const { userId, id } = account;
    let played, sets;
    try {
      played = await psn.playedGames(npsso, account.externalId, signal);
      sets = await psn.trophySets(npsso, account.externalId, signal);
    } catch (error) {
      if (error instanceof PsnPrivateError) {
        stop(account, runId, "private", "The profile hides its games or trophies");
      }
      throw error;
    }
    const { owners, checked } = await linkTrophySets(account, npsso, played, signal);
    const { games, trophies } = mergePsnLibrary(played, sets, owners);

    const pending = saveOwnedGames(
      db,
      userId,
      id,
      runId,
      games.map((game): OwnedGame => game),
      snapshotDay(now(), timeZoneOf(userId)),
      now(),
      startedSince,
      trackChanges,
    );
    saveTrophySummaries(db, userId, id, runId, trophies);
    if (isRunLive(db, userId, id, runId)) markAchievementsChecked(db, userId, id, checked, now());
    queuePortions(account, runId, pending);
  }

  /**
   * A person can't get round the daily limit by connecting again: the account's earlier row,
   * with its time of the last sync, only turns up once Sony has named the account.
   */
  function isTooSoon(row: ConnectionRow): boolean {
    const waiting = row.status === "private" || row.status === "not_found";
    const soon = new Date(now().getTime() + PSN_SYNC_SLACK_MS);
    return !waiting && nextPsnSyncAt(row.syncedAt, soon) !== undefined;
  }

  async function syncPsn(found: ConnectionRow, job: JobContext): Promise<void> {
    const { userId } = found;
    const npsso = keys.psn();
    if (npsso === undefined) {
      updateConnection(db, userId, found.id, { status: "no_key", statusDetail: null });
      throw new PermanentJobError("The PlayStation token is not set");
    }
    if (isPsnRefused()) {
      updateConnection(db, userId, found.id, { status: "key_expired", statusDetail: null });
      throw new PermanentJobError("PlayStation refused the sign-in token");
    }
    // Checked here and not only on the button: the nightly run and a queued job count too.
    // A profile that was hidden or not found got nothing last time, so it may ask again.
    if (isTooSoon(found)) {
      if (found.status === "pending" || found.status === "key_expired") {
        updateConnection(db, userId, found.id, { status: "ok", statusDetail: null });
      }
      return;
    }

    const runId = job.id;
    const row = updateConnection(db, userId, found.id, {
      status: "syncing",
      runId,
      runTotal: 0,
      runDone: 0,
      runStartedAt: now(),
    });
    if (!row) return;
    // Moves to the account's earlier row as soon as that is known, so that a failure later on
    // is written where the person looks, not on a row that is gone.
    let account: ConnectionRow = row;
    try {
      const resolved = await resolvePsnAccount(row, npsso, job.signal, runId);
      if (!resolved) return;
      account = resolved;
      if (resolved.id !== row.id && isTooSoon({ ...resolved, status: found.status })) {
        updateRun(db, userId, resolved.id, runId, { status: "ok", statusDetail: null });
        return;
      }
      await importPsnGames(resolved, npsso, job.signal, runId);
    } catch (error) {
      if (error instanceof PsnTokenError) {
        keys.markPsnRefused(npsso, now());
        updateRun(db, userId, account.id, runId, { status: "key_expired" });
        throw new PermanentJobError(error.message);
      }
      if (!(error instanceof PermanentJobError) && !job.signal.aborted) {
        updateRun(db, userId, account.id, runId, { status: "unavailable" });
      }
      throw error;
    }
  }

  /** The row of the account behind the gamertag, with the name and picture brought up to date. */
  async function resolveXboxAccount(
    row: ConnectionRow,
    signal: AbortSignal,
    runId: string,
  ): Promise<{ account: ConnectionRow & { externalId: string }; gamerscore: number } | undefined> {
    const gamertag = parseGamertag(row.profileInput);
    const profile = gamertag === undefined ? undefined : await xbox.profile(gamertag, signal);
    if (!profile) return stop(row, runId, "not_found", "No Xbox profile has this gamertag");
    const account = settleAccount(row, profile.xuid, runId);
    if (!account) return undefined;
    await savePlayer(account, runId, profile.gamertag, profile.avatarUrl);
    return { account, gamerscore: profile.gamerscore };
  }

  async function importXboxGames(
    account: ConnectionRow & { externalId: string },
    gamerscore: number,
    signal: AbortSignal,
    runId: string,
  ): Promise<void> {
    const { userId, id } = account;
    const titles = importableTitles(await xbox.titles(account.externalId, signal));
    // A private history answers like an empty one; the gamerscore, seen either way, tells them
    // apart. What an earlier sync brought stays.
    if (titles.length === 0 && gamerscore > 0) {
      stop(account, runId, "private", "The profile hides its game history");
    }
    const minutes = new Map<string, number>();
    for (const batch of chunk(titles, TITLES_PER_STATS_QUERY)) {
      const found = await xbox.minutesPlayed(
        account.externalId,
        batch.map(({ titleId }) => titleId),
        signal,
      );
      for (const [titleId, value] of found) minutes.set(titleId, value);
    }

    const pending = saveOwnedGames(
      db,
      userId,
      id,
      runId,
      titles.map((title): OwnedGame => ({
        externalId: title.titleId,
        name: title.name,
        minutes: minutes.get(title.titleId) ?? 0,
        lastPlayedAt: title.lastPlayedAt,
        // Some older games keep no minutes: there is no history of them to write.
        hasPlaytime: minutes.has(title.titleId),
        storeId: title.productId,
      })),
      snapshotDay(now(), timeZoneOf(userId)),
      now(),
      startedSince,
      trackChanges,
    );
    // The list of played games doesn't tell how many achievements a started game has: that
    // waits for the game's own list, which keeps the counts it brought until the next one.
    const known = listSummaryCounts(db, userId, id);
    saveTrophySummaries(
      db,
      userId,
      id,
      runId,
      titles
        .filter(({ achievements: counts }) => counts.totalGamerscore > 0)
        .map((title) => ({
          setId: title.titleId,
          externalId: title.titleId,
          name: title.name,
          platform: "",
          ...(known.get(title.titleId) ?? { earned: 0, total: 0, progress: 0 }),
          platinum: false,
          service: isXbox360Title(title) ? "xbox360" : "xbox",
          version: String(title.achievements.totalGamerscore),
          hasGroups: false,
          sourceUpdatedAt: xboxSummaryKey(title.achievements),
        })),
    );
    queuePortions(account, runId, pending);
  }

  async function syncXbox(found: ConnectionRow, job: JobContext): Promise<void> {
    const { userId } = found;
    if (isXboxRefused()) {
      updateConnection(db, userId, found.id, { status: "key_expired", statusDetail: null });
      throw new PermanentJobError("Microsoft refused the Xbox sign-in");
    }
    if (keys.xbox() === undefined) {
      updateConnection(db, userId, found.id, { status: "no_key", statusDetail: null });
      throw new PermanentJobError("The admin has not signed in to Xbox");
    }
    if (isTooSoon(found)) {
      if (found.status === "pending" || found.status === "key_expired") {
        updateConnection(db, userId, found.id, { status: "ok", statusDetail: null });
      }
      return;
    }

    const runId = job.id;
    const row = updateConnection(db, userId, found.id, {
      status: "syncing",
      runId,
      runTotal: 0,
      runDone: 0,
      runStartedAt: now(),
    });
    if (!row) return;
    let account: ConnectionRow = row;
    try {
      const resolved = await resolveXboxAccount(row, job.signal, runId);
      if (!resolved) return;
      account = resolved.account;
      if (
        resolved.account.id !== row.id &&
        isTooSoon({ ...resolved.account, status: found.status })
      ) {
        updateRun(db, userId, resolved.account.id, runId, { status: "ok", statusDetail: null });
        return;
      }
      await importXboxGames(resolved.account, resolved.gamerscore, job.signal, runId);
    } catch (error) {
      if (error instanceof XboxSignInError) {
        keys.markXboxRefused(error.kind, error.fingerprint);
        updateRun(db, userId, account.id, runId, { status: "key_expired" });
        throw new PermanentJobError(error.message);
      }
      if (!(error instanceof PermanentJobError) && !job.signal.aborted) {
        updateRun(db, userId, account.id, runId, { status: "unavailable" });
      }
      if (error instanceof XboxRateLimitError && error.retryAfterMs !== undefined) {
        throw new DeferJobError(
          new Date(now().getTime() + error.retryAfterMs),
          true,
          error.message,
        );
      }
      throw error;
    }
  }

  /**
   * Asks Epic as the person, with the token stored now, which Epic replaces at every renewal. A
   * refusal signs the connection out, whichever request met it.
   */
  async function asEpicUser<T>(
    { userId, id }: Pick<ConnectionRow, "userId" | "id">,
    ask: (session: EpicSession) => Promise<T>,
  ): Promise<T> {
    // As stored, so that only this very sign-in is replaced or forgotten: the person may
    // disconnect or sign in again while Epic answers.
    let used: string | null = null;
    const session: EpicSession = {
      id,
      refreshToken() {
        used = findConnection(db, userId, id)?.credentials ?? null;
        const token = used === null ? undefined : keys.credentials.decrypt(id, used);
        // Encrypted under another APP_SECRET, it is as good as revoked.
        if (token === undefined) throw new EpicSignInError("revoked");
        return token;
      },
      saveRefreshToken(token: string) {
        if (used === null) return;
        replaceCredentials(db, userId, id, used, keys.credentials.encrypt(id, token));
      },
    };
    try {
      return await ask(session);
    } catch (error) {
      if (error instanceof EpicSignInError) {
        const detail = error.kind === "client_disabled" ? error.kind : null;
        signOutConnection(db, userId, id, used, detail);
        throw new PermanentJobError(error.message);
      }
      if (error instanceof EpicRateLimitError && error.retryAfterMs !== undefined) {
        throw new DeferJobError(
          new Date(now().getTime() + error.retryAfterMs),
          true,
          error.message,
        );
      }
      throw error;
    }
  }

  /**
   * On a job's last attempt, goes on without the one game Epic keeps failing on rather than hold
   * up all the others: the next sync asks about it again. A few failures in a row
   * fail the job after all when `looksDown` says that Epic itself is down.
   */
  function skippingStuck(job: JobContext, looksDown: () => boolean = () => false) {
    let inRow = 0;
    return async <T>(ask: () => Promise<T>): Promise<T | typeof STUCK> => {
      try {
        const answer = await ask();
        inRow = 0;
        return answer;
      } catch (error) {
        const isLast = job.attempt >= job.maxAttempts && !job.signal.aborted;
        if (!isLast || !(error instanceof EpicError) || error instanceof EpicRateLimitError) {
          throw error;
        }
        inRow += 1;
        if (inRow >= STUCK_IN_ROW_LIMIT && looksDown()) throw error;
        console.error(`${error.message}; going on without one game`);
        return STUCK;
      }
    };
  }

  /**
   * How many achievements the person has in each game, or undefined when Epic didn't say. The hours
   * matter more: a failure here keeps the sync going and the summaries as they were.
   */
  async function epicUnlockedCounts(
    session: EpicSession,
    accountId: string,
    signal: AbortSignal,
  ): Promise<Map<string, number> | undefined> {
    try {
      return await epic.unlockedCounts(session, accountId, signal);
    } catch (error) {
      if (signal.aborted || !(error instanceof EpicError)) throw error;
      console.error(`Epic Games achievements could not be read: ${error.reason}`);
      return undefined;
    }
  }

  /**
   * One summary per namespace, whether or not the game has achievements: only its list tells, and
   * keeps the counts it brought until the next one.
   */
  function saveEpicSummaries(
    { userId, id }: ConnectionRow,
    runId: string,
    records: EpicLibraryRecord[],
    unlocked: Map<string, number>,
  ): void {
    const items = listImportItems(db, userId, id);
    const toCopy = ({
      appName,
      namespace,
      acquiredAt,
    }: Pick<EpicLibraryRecord, "appName" | "namespace" | "acquiredAt">) => {
      const item = items.get(appName);
      return item === undefined || item.state === "skipped"
        ? []
        : [
            {
              appName,
              namespace,
              acquiredAt,
              name: item.name,
              minutes: item.minutes,
              // One still waiting for a match may yet lead to a game.
              inCollection: item.state === "matched" || item.state === "pending",
            },
          ];
    };
    // A game gone from the library keeps what it had, like its hours.
    const summaries = listTrophySummaries(db, userId, id);
    const listed = new Set(records.map(({ appName }) => appName));
    const gone = [...summaries.values()].filter(({ externalId }) => !listed.has(externalId));
    const copies = [
      ...records.flatMap(toCopy),
      ...gone.flatMap(({ externalId, setId }) =>
        toCopy({ appName: externalId, namespace: setId, acquiredAt: null }),
      ),
    ];
    for (const [namespace, group] of Map.groupBy(copies, (copy) => copy.namespace)) {
      const owner = epicSetOwner(group);
      if (owner === undefined) continue;
      const known = summaries.get(namespace);
      const before = parseEpicSummaryKey(known?.sourceUpdatedAt ?? null);
      const count = unlocked.get(namespace) ?? 0;
      const summary: TrophySummary = {
        setId: namespace,
        externalId: owner.appName,
        name: owner.name,
        platform: "",
        earned: known?.earned ?? 0,
        total: known?.total ?? 0,
        progress: known?.progress ?? 0,
        platinum: false,
        service: "",
        version: EPIC_LIST_VERSION,
        hasGroups: false,
        sourceUpdatedAt: epicSummaryKey({
          // Nobody loses an achievement: a game Epic left out this time still has its own.
          unlocked: count > 0 ? count : before.unlocked,
          minutes: group.reduce((total, { minutes }) => total + minutes, 0),
        }),
      };
      summaries.set(namespace, summary);
    }
    saveTrophySummaries(db, userId, id, runId, [...summaries.values()]);
  }

  async function importEpicGames(
    account: ConnectionRow & { externalId: string },
    session: EpicSession,
    job: JobContext,
    runId: string,
  ): Promise<void> {
    const { userId, id, syncedAt } = account;
    const { signal } = job;
    const records = await epic.library(session, signal);

    // The library's own names are often internal ones, and it holds add-ons next to games: the
    // catalog tells them apart, and is only asked about what wasn't there before.
    const before = listImportItems(db, userId, id);
    const fresh = records.filter(({ appName }) => !before.has(appName));
    const described = epicCatalog.get(id) ?? new Map<string, EpicCatalogItem>();
    epicCatalog.set(id, described);
    // A first import had better wait than bring a small part of the library. Later on, a few games
    // Epic always fails on may be all that is left to ask about, and must not hold up the hours.
    const isMostlyUnknown = () => syncedAt === null && described.size < fresh.length / 2;
    const unlessStuck = skippingStuck(job, isMostlyUnknown);
    const unasked = fresh.filter(({ catalogItemId }) => !described.has(catalogItemId));
    for (const [namespace, group] of Map.groupBy(unasked, (record) => record.namespace)) {
      if (!isRunLive(db, userId, id, runId)) return;
      const ids = [...new Set(group.map(({ catalogItemId }) => catalogItemId))];
      const items = await unlessStuck(() => epic.catalogItems(session, namespace, ids, signal));
      if (items === STUCK) continue;
      for (const [itemId, item] of items) described.set(itemId, item);
    }

    if (isMostlyUnknown()) throw new EpicError("the catalog told too little");

    const minutes = await epic.minutesPlayed(session, account.externalId, signal);
    // Before anything is written: an attempt after that would take the new hours for the old ones.
    const unlocked = await epicUnlockedCounts(session, account.externalId, signal);
    const time = now();
    const games: OwnedGame[] = [];
    const extras: { externalId: string; name: string }[] = [];
    const namespaces = new Map<string, string>();
    let unknown = 0;
    for (const { appName, namespace, catalogItemId, acquiredAt } of records) {
      const earlier = before.get(appName);
      if (earlier?.state === "skipped") continue;
      const item = described.get(catalogItemId);
      if (earlier === undefined) {
        // Without an answer there is no telling what it is: the next sync asks again.
        if (item === undefined) {
          unknown += 1;
          continue;
        }
        if (!isEpicGame(item)) {
          extras.push({ externalId: appName, name: item.title });
          continue;
        }
      }
      const played = minutes.get(appName) ?? earlier?.minutes ?? 0;
      const started = playedSinceSync({
        minutes: played,
        minutesBefore: earlier?.minutes,
        acquiredAt,
        previousSyncAt: syncedAt,
      });
      games.push({
        externalId: appName,
        name: earlier?.name ?? item?.title ?? appName,
        minutes: played,
        lastPlayedAt: started ? time : (earlier?.lastPlayedAt ?? null),
        hasPlaytime: minutes.has(appName),
        storeId: earlier?.storeId ?? null,
      });
      if (!earlier?.storeId) namespaces.set(appName, namespace);
    }
    // It would pass for an empty library until the next day.
    if (games.length === 0 && unknown > 0) throw new EpicError("the catalog told nothing");

    addSkippedItems(db, userId, id, runId, extras);
    const pending = saveOwnedGames(
      db,
      userId,
      id,
      runId,
      games,
      snapshotDay(time, timeZoneOf(userId)),
      time,
      startedSince,
      trackChanges,
      syncedAt === null
        ? undefined
        : { date: snapshotDay(syncedAt, timeZoneOf(userId)), takenAt: syncedAt },
    );
    epicCatalog.delete(id);
    if (unlocked) saveEpicSummaries(account, runId, records, unlocked);
    const saved = listImportItems(db, userId, id);
    queuePortions(
      account,
      runId,
      pending,
      new Map(
        [...namespaces].flatMap(([appName, namespace]) => {
          const item = saved.get(appName);
          return item === undefined ? [] : [[item.id, namespace]];
        }),
      ),
    );
  }

  async function syncEpic(found: ConnectionRow, job: JobContext): Promise<void> {
    const { userId, id } = found;
    if (found.status === "signed_out") return;
    if (isTooSoon(found)) {
      if (found.status === "pending") {
        updateConnection(db, userId, id, { status: "ok", statusDetail: null });
      }
      return;
    }

    const runId = job.id;
    const row = updateConnection(db, userId, id, {
      status: "syncing",
      runId,
      runTotal: 0,
      runDone: 0,
      runStartedAt: now(),
    });
    if (!row) return;
    try {
      await asEpicUser(row, async (session) => {
        const { accountId, displayName } = await epic.renew(session, job.signal);
        const live = updateRun(db, userId, id, runId, { displayName, profileInput: displayName });
        if (!live) return;
        await importEpicGames({ ...live, externalId: accountId }, session, job, runId);
      });
    } catch (error) {
      if (!(error instanceof PermanentJobError) && !job.signal.aborted)
        updateRun(db, userId, id, runId, { status: "unavailable" });
      throw error;
    }
  }

  async function sync(
    { userId, connectionId }: { userId: string; connectionId: string },
    job: JobContext,
  ): Promise<void> {
    const found = findConnection(db, userId, connectionId);
    // Disconnected while the job waited, or folded into an earlier row of the same account.
    if (!found || found.status === "disconnected") return;
    if (found.provider === "psn") {
      await syncPsn(found, job);
      return;
    }
    if (found.provider === "xbox") {
      await syncXbox(found, job);
      return;
    }
    if (found.provider === "epic") {
      await syncEpic(found, job);
      return;
    }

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
      const resolved = await resolveSteamAccount(row, apiKey, job.signal, runId);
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

  async function match(payload: JobPayload<"library.match">, job: JobContext): Promise<void> {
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

  /** Counts the games new to the collection, and tells the diary once for the whole portion. */
  async function matchPortion(
    portion: JobPayload<"library.match">,
    job: JobContext,
  ): Promise<void> {
    const provider = findConnection(db, portion.userId, portion.connectionId)?.provider;
    if (provider === undefined) return;
    const tally = { added: 0 };
    try {
      await matchItems(portion, provider, tally, job);
    } finally {
      library.countImported(portion.userId, provider, tally.added);
    }
  }

  /**
   * Finds the store IDs of a portion's games, which Epic only tells one namespace at a time.
   * Answers with the items it couldn't ask about.
   */
  async function findEpicOffers(
    { userId, connectionId, runId, itemIds, namespaces = {} }: JobPayload<"library.match">,
    job: JobContext,
  ): Promise<Set<string>> {
    const stuck = new Set<string>();
    const waiting = listPendingItems(db, userId, connectionId, itemIds).filter(
      ({ storeId: stored }) => stored === null,
    );
    const unlessStuck = skippingStuck(job);
    const byNamespace = Map.groupBy(waiting, ({ id }) => namespaces[id]);
    for (const [namespace, items] of byNamespace) {
      if (namespace === undefined) continue;
      if (!isRunLive(db, userId, connectionId, runId)) break;
      const offer = await unlessStuck(() =>
        asEpicUser({ userId, id: connectionId }, (session) =>
          epic.baseOffer(session, namespace, job.signal),
        ),
      );
      for (const { id } of items) {
        if (offer === STUCK) stuck.add(id);
        else if (offer !== undefined) setItemStoreId(db, userId, id, offer);
      }
    }
    return stuck;
  }

  async function matchItems(
    portion: JobPayload<"library.match">,
    provider: ConnectionProvider,
    tally: { added: number },
    job: JobContext,
  ): Promise<void> {
    const { userId, connectionId, runId, itemIds } = portion;
    // Checked again after every wait on IGDB: a disconnect meanwhile ends the run's writes.
    const live = () => isRunLive(db, userId, connectionId, runId);
    if (!live()) return;
    // Without catalog keys the games wait anyway, and so can the questions to Epic.
    const stuck =
      provider === "epic" && catalog.isConfigured()
        ? await findEpicOffers(portion, job)
        : new Set<string>();
    const byStore = MATCHED_BY_STORE[provider];
    const pending = listPendingItems(db, userId, connectionId, itemIds)
      .filter(({ id }) => !stuck.has(id))
      .map((item) => ({ ...item, storeId: storeId(provider, item) }));
    const storeIds = pending.flatMap(({ storeId: id }) => id ?? []);
    const bind = (itemId: string, gameId: string, by: MatchedBy) => {
      if (!live()) return;
      if (library.addImported(userId, gameId)) tally.added += 1;
      setItemMatched(db, userId, itemId, gameId, by);
    };

    // What this server already knows needs no question to IGDB.
    const known = catalog.knownExternalIds(provider, storeIds);
    const rest = pending.filter((item) => {
      const gameId = item.storeId === undefined ? undefined : known.get(item.storeId);
      if (gameId !== undefined) bind(item.id, gameId, byStore);
      return gameId === undefined;
    });

    // Without catalog keys the rest wait for the next sync rather than being given up on.
    if (rest.length > 0 && catalog.isConfigured()) {
      const linked = await catalog.matchExternalIds(
        provider,
        rest.flatMap(({ storeId: id }) => id ?? []),
        job.signal,
      );
      const unmatched: string[] = [];
      for (const item of rest) {
        // Disconnected meanwhile: the rest would only cost IGDB requests for nothing.
        if (!live()) return;
        const byId = item.storeId === undefined ? undefined : linked.get(item.storeId);
        const gameId = byId ?? (await catalog.matchTitle(item.name, job.signal));
        if (gameId === undefined) unmatched.push(item.id);
        else bind(item.id, gameId, byId === undefined ? "title" : byStore);
      }
      if (live()) setItemsUnmatched(db, userId, unmatched);
    }
  }

  function syncAll(): void {
    const time = new Date(now().getTime() + PSN_SYNC_SLACK_MS);
    const blocked = {
      steam: false,
      psn: !isAvailable("psn") || isPsnRefused(),
      xbox: keys.xbox() === undefined,
      epic: false,
    };
    for (const row of listConnectionsToSync(db, WAITING_FOR_PERSON)) {
      // A missing or refused key gets fixed by the admin, not the person, so those come back on
      // their own once it is.
      if (row.provider === "steam" && row.status === "no_key" && !isAvailable("steam")) continue;
      if (isDailyLimited(row.provider)) {
        if (blocked[row.provider]) continue;
        // A sync by hand less than a day ago stands in for tonight's.
        if (nextPsnSyncAt(row.syncedAt, time) !== undefined) continue;
      }
      queueSync(row.userId, row.id);
    }
  }

  /**
   * After a new sign-in or token, the connections a refusal stopped sync at once rather than at
   * night: some of them never got a first import. Each still keeps to its daily limit.
   */
  function resume(provider: ConnectionProvider): void {
    for (const row of listConnectionsToSync(db, WAITING_FOR_PERSON)) {
      if (row.provider !== provider || row.status !== "key_expired") continue;
      updateConnection(db, row.userId, row.id, { status: "pending", statusDetail: null });
      queueSync(row.userId, row.id);
    }
  }

  const xboxSignIn = createXboxSignIn({
    xbox,
    keys,
    jobs,
    now,
    onSignedIn: () => {
      resume("xbox");
    },
  });

  return {
    loadAchievements: achievements.load,
    achievements: achievements.forGame,

    /** The picture of the person's own connection only. */
    async avatar(userId: string, id: string): Promise<Buffer | undefined> {
      const row = findConnection(db, userId, id);
      return row?.avatarUrl ? avatars.read(id) : undefined;
    },

    list(userId: string): { cards: ConnectionCard[]; timeZone: string | null } {
      return {
        cards: PROVIDERS.map((provider): ConnectionCard => {
          const live = findLiveConnection(db, userId, provider);
          return {
            provider,
            available: isAvailable(provider),
            connection: live ? toItem(userId, live) : null,
          };
        }),
        timeZone: getUserSetting(db, userId).timeZone,
      };
    },

    resumePsn(): void {
      resume("psn");
    },

    /** The admin's Xbox sign-in by a code typed at microsoft.com/link. */
    xboxSignIn,

    /**
     * Connections brought over from another server: each syncs at once, like a new one, or
     * waits for the admin's key the way any connection without one does.
     */
    resumeImported(userId: string, ids: string[]): void {
      for (const id of ids) {
        const row = findConnection(db, userId, id);
        if (!row || row.status === "disconnected") continue;
        if (row.provider === "epic") {
          // The sign-in stays on the server it was made on: here the person signs in again.
          signOutConnection(db, userId, id, null, null);
        } else if (!isAvailable(row.provider)) {
          updateConnection(db, userId, id, { status: "no_key", statusDetail: null });
        } else if (isRefused(row.provider)) {
          updateConnection(db, userId, id, { status: "key_expired", statusDetail: null });
        } else {
          queueFirstSync(userId, id);
        }
      }
    },

    /** Whether Sony takes this NPSSO token, for the admin who just typed it. */
    checkPsnToken: (npsso: string) => psn.checkToken(npsso),

    /**
     * Signs in to Epic Games with the text copied from its page: a first connection, or a new
     * sign-in to the account already connected. The code lives a few minutes and the person is
     * watching, so it is exchanged here rather than in a job.
     */
    async connectEpic(userId: string, text: string, timeZone: string | undefined) {
      const parsed = parseEpicSignIn(text);
      if (parsed.kind !== "code") return { kind: parsed.kind } as const;
      let account: EpicAccount;
      try {
        account = await epic.signIn(parsed.code, AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS));
      } catch (error) {
        if (error instanceof EpicCodeError) return { kind: "code_expired" } as const;
        if (error instanceof EpicSignInError) return { kind: "client_disabled" } as const;
        // The person only learns that it failed; the reason is for whoever runs the server.
        if (error instanceof EpicError) console.error(error.message);
        return { kind: "unreachable" } as const;
      }
      const { accountId, displayName, refreshToken } = account;

      // Looked up only now: another tab may have connected while Epic answered.
      const live = findLiveConnection(db, userId, "epic");
      if (live && live.externalId !== accountId) {
        return { kind: "other_account", name: displayName } as const;
      }
      saveTimeZone(userId, timeZone);
      const row = inTransaction(db, () => {
        const known =
          live ??
          findConnectionByAccount(db, userId, "epic", accountId) ??
          insertConnection(
            db,
            userId,
            { provider: "epic", externalId: accountId, profileInput: displayName },
            now(),
          );
        return updateConnection(db, userId, known.id, {
          status: "pending",
          statusDetail: null,
          profileInput: displayName,
          displayName,
          credentials: keys.credentials.encrypt(known.id, refreshToken),
          signedInAt: now(),
          // A sync still running with the sign-in before this one writes nothing more.
          runId: null,
        });
      });
      if (!row) return { kind: "unreachable" } as const;
      epic.forget(row.id);
      queueFirstSync(userId, row.id);
      return { kind: "connected", connection: toItem(userId, row) } as const;
    },

    connect(
      userId: string,
      provider: ProfileProvider,
      input: string,
      timeZone: string | undefined,
    ) {
      const profile = parseProfile(provider, input);
      if (!profile) return "invalid-profile" as const;
      if (!isAvailable(provider)) return "no-key" as const;
      const live = findLiveConnection(db, userId, provider);
      // A profile that wasn't found is a typo to correct, not an account to keep.
      if (live?.status === "not_found") {
        updateConnection(db, userId, live.id, { status: "disconnected" });
      } else if (live) {
        return "already-connected" as const;
      }
      saveTimeZone(userId, timeZone);

      const profileInput = input.trim();
      const steamId = typeof profile === "object" && profile.kind === "id" ? profile.steamId : null;
      const earlier =
        steamId === null ? undefined : findConnectionByAccount(db, userId, provider, steamId);
      const row = earlier
        ? updateConnection(db, userId, earlier.id, {
            status: "pending",
            statusDetail: null,
            profileInput,
          })
        : insertConnection(
            db,
            userId,
            // A PSN account's number is only known once Sony is asked about the name.
            { provider, externalId: steamId, profileInput },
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
      if (!isAvailable(row.provider)) return "no-key" as const;
      if (isRefused(row.provider) || row.status === "signed_out") return "no-key" as const;
      if (nextSyncOf(row) !== undefined) return "too-soon" as const;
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
        credentials: null,
      });
      epic.forget(id);
      epicCatalog.delete(id);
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
