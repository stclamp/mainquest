import type { AchievementSet, AchievementListState } from "@mainquest/contracts";
import {
  countUsage,
  findConnection,
  findSetToLoad,
  findSetVersion,
  listGameSets,
  listSetAchievements,
  listSetDefinitions,
  listSetsToLoad,
  recountSet,
  saveDefinitions,
  saveDetails,
  saveEarned,
  saveSummaryCounts,
  setListState,
} from "@mainquest/db";
import type {
  AchievementDetail,
  AchievementProvider,
  ConnectionRow,
  ConnectionStatus,
  Db,
  GameAchievementSet,
  NewAchievement,
  SetToLoad,
} from "@mainquest/db";
import {
  achievementListCost,
  EPIC_DAILY_REQUESTS,
  isListStale,
  listsToLoad,
  localDate,
  parseEpicSummaryKey,
  PSN_DAILY_REQUESTS,
  steamListsToLoad,
  XBOX_DAILY_REQUESTS,
} from "@mainquest/domain";
import type { AchievementLanguage } from "@mainquest/domain";
import { EpicError } from "../../providers/epic.js";
import type { EpicAchievement, EpicClient, EpicSession } from "../../providers/epic.js";
import { PsnPrivateError, PsnTokenError } from "../../providers/psn.js";
import type { PsnClient, PsnSetRef, PsnTrophyDefinition } from "../../providers/psn.js";
import { fileName, SteamError } from "../../providers/steam.js";
import type {
  SteamAchievementDefinition,
  SteamClient,
  SteamLanguage,
  SteamPlayerAchievement,
} from "../../providers/steam.js";
import { trophyIconKey } from "../../providers/trophy-icons.js";
import { XboxRateLimitError, XboxSignInError } from "../../providers/xbox.js";
import type { XboxAchievement, XboxClient } from "../../providers/xbox.js";
import type { KeyStore } from "../admin/keys.js";
import { DeferJobError, PermanentJobError } from "../jobs/index.js";
import type { JobContext, Jobs } from "../jobs/index.js";

// A sign-in can come in the middle of a list: two more requests on top of the list's own.
const SIGN_IN_COST = 2;

// The connection can't load anything until the person or the admin does something.
const BLOCKED: ConnectionStatus[] = [
  "private",
  "not_found",
  "no_key",
  "key_expired",
  "signed_out",
  "disconnected",
];

const TYPES = ["platinum", "gold", "silver", "bronze"] as const;
type TrophyType = (typeof TYPES)[number];
/** Sony leaves a text empty rather than out when a game has none in that language. */
const textOr = (text: string | undefined, fallback: string) =>
  text === undefined || text === "" ? fallback : text;

const trophyType = (type: string | null): TrophyType | null =>
  TYPES.find((known) => known === type) ?? null;

interface AchievementsOptions {
  db: Db;
  psn: PsnClient;
  steam: Pick<
    SteamClient,
    "achievementSchema" | "playerAchievements" | "achievementRates" | "earnedTexts"
  >;
  xbox: Pick<XboxClient, "achievements">;
  epic: Pick<EpicClient, "achievements" | "unlocked">;
  /** Asks Epic with the person's own sign-in, and signs the connection out when Epic refuses it. */
  asEpicUser: <T>(
    row: Pick<ConnectionRow, "userId" | "id">,
    ask: (session: EpicSession) => Promise<T>,
  ) => Promise<T>;
  keys: Pick<
    KeyStore,
    "psn" | "psnToken" | "markPsnRefused" | "steam" | "xbox" | "markXboxRefused"
  >;
  jobs: Pick<Jobs, "enqueue">;
  now: () => Date;
  serverTimeZone: string;
  dailyRequests?: number | undefined;
  xboxDailyRequests?: number | undefined;
  epicDailyRequests?: number | undefined;
}

// A list can need the sign-in renewed first: three more requests on top of its own.
const XBOX_SIGN_IN_COST = 3;

// What one list of Epic's can take: a renewed sign-in, what the person has, and two languages.
const EPIC_LIST_COST = 4;
// Epic tells no version of a list, and one without a version counts as not known yet.
export const EPIC_LIST_VERSION = "1";

/** How many achievements Xbox's list of played games says the person has, from its key. */
const currentAchievements = (key: string | null) => Number(key?.split("/")[0] ?? "0") || 0;

// Steam refusing the key or the profile: asking again won't change the answer.
const STEAM_REFUSALS = ["401", "403"];

/** Text that tells one earned achievement from another in Steam's summaries. */
const textKey = (name: string, iconFile: string) => `${name}\n${iconFile}`;

/**
 * Trophy and achievement lists, one set at a time. The shared descriptions are asked for once per
 * version of a set and the person's own part only when the set changed. Sony counts every
 * request the server makes, so for it the whole server also stops for the day at a fixed number.
 */
export function createAchievements({
  db,
  psn,
  steam,
  keys,
  jobs,
  now,
  serverTimeZone,
  dailyRequests = PSN_DAILY_REQUESTS,
  xbox,
  xboxDailyRequests = XBOX_DAILY_REQUESTS,
  epic,
  asEpicUser,
  epicDailyRequests = EPIC_DAILY_REQUESTS,
}: AchievementsOptions) {
  const today = () => localDate(now(), serverTimeZone);
  const requestsLeft = () => dailyRequests - countUsage(db, "psn", today());
  const xboxRequestsLeft = () => xboxDailyRequests - countUsage(db, "xbox", today());
  const epicRequestsLeft = () => epicDailyRequests - countUsage(db, "epic", today());
  const isRefused = () => keys.psnToken(now())?.refused ?? false;
  /** The admin's side is missing, so no list of the provider can load. */
  function isUnavailable(provider: AchievementProvider): boolean {
    if (provider === "steam") return keys.steam() === undefined;
    if (provider === "xbox") return keys.xbox() === undefined;
    // Each person signs in to Epic Games themselves.
    if (provider === "epic") return false;
    return isRefused() || keys.psn() === undefined;
  }

  const costOf = (set: { setId: string; version: string; hasGroups: boolean }) =>
    achievementListCost(findSetVersion(db, "psn", set.setId) !== set.version, set.hasGroups) +
    SIGN_IN_COST;

  /** The list in English, and in Russian too when the shared descriptions are missing or old. */
  const xboxCostOf = (set: { setId: string; version: string }) =>
    (findSetVersion(db, "xbox", set.setId) === set.version ? 1 : 2) + XBOX_SIGN_IN_COST;

  /** Whether the day's requests cover the list, for the services that count them. */
  function canAfford(provider: AchievementProvider, set: SetToLoad | GameAchievementSet): boolean {
    if (provider === "psn") return requestsLeft() >= costOf(set);
    if (provider === "xbox") return xboxRequestsLeft() >= xboxCostOf(set);
    if (provider === "epic") return epicRequestsLeft() >= EPIC_LIST_COST;
    return true;
  }

  // Before any other work that is due, so a page that asks gets its list first.
  const FRONT = new Date(0);

  function enqueue(userId: string, connectionId: string, setIds: string[], front: boolean): void {
    const start = now().getTime();
    setIds.forEach((setId, index) => {
      jobs.enqueue(
        "library.achievements",
        { userId, connectionId, setId },
        {
          userId,
          dedupeKey: `achievements:${connectionId}:${setId}`,
          // In the order given, the queue taking the earliest first; a millisecond apart and
          // never later than now, so none waits on the clock.
          runAt: front ? FRONT : new Date(start - (setIds.length - index)),
          // A list pausing after Sony failed keeps its pause, however often the page asks.
          keepRetryPause: true,
        },
      );
    });
    setListState(db, userId, connectionId, setIds, "queued");
  }

  /** After a sync: every list of the collection that changed, the most recently played first. */
  function queueChanged(userId: string, connectionId: string): void {
    const provider = findConnection(db, userId, connectionId)?.provider;
    if (provider === undefined) return;
    // A set known only from before the server kept versions waits for its next sync.
    const known = listSetsToLoad(db, userId, connectionId).filter(({ version }) => version !== "");
    // The others tell no moment a game's achievements changed: the last play stands in.
    if (provider === "epic") {
      // A first import brings no last plays at all: the most played games go first there.
      const minutesOf = (set: SetToLoad) => parseEpicSummaryKey(set.sourceUpdatedAt).minutes;
      known.sort((a, b) => minutesOf(b) - minutesOf(a));
    }
    const sets = provider === "psn" ? listsToLoad(known) : steamListsToLoad(known);
    enqueue(
      userId,
      connectionId,
      sets.map(({ setId }) => setId),
      false,
    );
  }

  /** Loads one list. Never throws for the day's limit: the next night's sync queues it again. */
  async function load(
    { userId, connectionId, setId }: { userId: string; connectionId: string; setId: string },
    job: JobContext,
  ): Promise<void> {
    const row = findConnection(db, userId, connectionId);
    if (row?.externalId === undefined || row.externalId === null) return;
    if (row.provider === "steam") {
      await loadSteam({ ...row, externalId: row.externalId }, setId, job);
      return;
    }
    if (row.provider === "xbox") {
      await loadXbox({ ...row, externalId: row.externalId }, setId, job);
      return;
    }
    if (row.provider === "epic") {
      await loadEpic({ ...row, externalId: row.externalId }, setId, job);
      return;
    }
    const npsso = keys.psn();
    if (BLOCKED.includes(row.status) || npsso === undefined || isRefused()) {
      setListState(db, userId, connectionId, [setId], "failed");
      return;
    }
    const set = findSetToLoad(db, userId, connectionId, setId);
    // Taken out of the collection meanwhile, or known only from before the server kept versions.
    if (!set || set.version === "") return;
    if (!isListStale(set)) {
      setListState(db, userId, connectionId, [setId], "ready");
      return;
    }
    if (requestsLeft() < costOf(set)) {
      setListState(db, userId, connectionId, [setId], "waiting");
      return;
    }

    const ref: PsnSetRef = { setId, service: set.service };
    try {
      if (findSetVersion(db, "psn", setId) !== set.version) {
        await saveSetDefinitions(npsso, ref, set, job.signal);
      }
      const earned = await psn.earnedTrophies(npsso, row.externalId, ref, job.signal);
      saveEarned(
        db,
        userId,
        connectionId,
        { provider: "psn", setId, loadedUpdatedAt: set.sourceUpdatedAt },
        earned.map(({ trophyId, earned: has, earnedAt, rate }) => ({
          achievementId: String(trophyId),
          earned: has,
          earnedAt,
          rate,
        })),
        now(),
      );
    } catch (error) {
      if (error instanceof PsnTokenError) {
        keys.markPsnRefused(npsso, now());
        setListState(db, userId, connectionId, [setId], "failed");
        throw new PermanentJobError(error.message);
      }
      if (error instanceof PsnPrivateError) {
        setListState(db, userId, connectionId, [setId], "failed");
        throw new PermanentJobError(error.message);
      }
      if (job.attempt >= job.maxAttempts && !job.signal.aborted) {
        setListState(db, userId, connectionId, [setId], "failed");
      }
      throw error;
    }
  }

  /** Steam has no daily limit to keep to: its provider only spaces the requests out. */
  async function loadSteam(
    row: ConnectionRow & { externalId: string },
    setId: string,
    job: JobContext,
  ): Promise<void> {
    const { userId, id: connectionId } = row;
    const apiKey = keys.steam();
    if (BLOCKED.includes(row.status) || apiKey === undefined) {
      setListState(db, userId, connectionId, [setId], "failed");
      return;
    }
    const set = findSetToLoad(db, userId, connectionId, setId);
    if (!set || set.version === "") return;
    if (!isListStale(set)) {
      setListState(db, userId, connectionId, [setId], "ready");
      return;
    }
    try {
      if (findSetVersion(db, "steam", setId) !== set.version) {
        await saveSteamDefinitions(apiKey, set, job.signal);
      }
      const earned = await steam.playerAchievements(apiKey, row.externalId, setId, job.signal);
      const rates = await steam.achievementRates(setId, job.signal);
      await saveHiddenDetails(apiKey, row.externalId, setId, earned, job.signal);
      saveEarned(
        db,
        userId,
        connectionId,
        { provider: "steam", setId, loadedUpdatedAt: set.sourceUpdatedAt },
        earned.map(({ id, earned: has, earnedAt }) => ({
          achievementId: id,
          earned: has,
          earnedAt,
          rate: rates.get(id) ?? null,
        })),
        now(),
      );
    } catch (error) {
      if (error instanceof SteamError && STEAM_REFUSALS.includes(error.reason)) {
        setListState(db, userId, connectionId, [setId], "failed");
        throw new PermanentJobError(error.message);
      }
      if (job.attempt >= job.maxAttempts && !job.signal.aborted) {
        setListState(db, userId, connectionId, [setId], "failed");
      }
      throw error;
    }
  }

  /**
   * One request gives the person's list with the shared descriptions; a second one, in Russian,
   * only when the server has no descriptions of this version yet. Only the list tells how many
   * achievements the game has, so the summary is written from it too.
   */
  async function loadXbox(
    row: ConnectionRow & { externalId: string },
    setId: string,
    job: JobContext,
  ): Promise<void> {
    const { userId, id: connectionId } = row;
    if (BLOCKED.includes(row.status) || keys.xbox() === undefined) {
      setListState(db, userId, connectionId, [setId], "failed");
      return;
    }
    const set = findSetToLoad(db, userId, connectionId, setId);
    if (!set || set.version === "") return;
    if (!isListStale(set)) {
      setListState(db, userId, connectionId, [setId], "ready");
      return;
    }
    if (!canAfford("xbox", set)) {
      setListState(db, userId, connectionId, [setId], "waiting");
      return;
    }
    const failed = (message: string): never => {
      setListState(db, userId, connectionId, [setId], "failed");
      throw new PermanentJobError(message);
    };
    const title = { titleId: setId, devices: set.service === "xbox360" ? ["Xbox360"] : [] };
    try {
      const english = await xbox.achievements(row.externalId, title, "en", job.signal);
      if (english === undefined) return failed("The profile hides its achievements");
      const earned = english.filter((item) => item.earned).length;
      // A private history lists every achievement as not unlocked: kept, it would wipe the
      // person's progress.
      if (earned === 0 && currentAchievements(set.sourceUpdatedAt) > 0) {
        return failed("Xbox listed no unlocked achievements for a game that has some");
      }
      if (findSetVersion(db, "xbox", setId) !== set.version) {
        const russian = await xbox.achievements(row.externalId, title, "ru", job.signal);
        // Without the Russian list the English text stands in for now, under no version, so
        // the next load asks for the Russian one again.
        saveXboxDefinitions(set, english, russian ?? [], russian === undefined ? "" : set.version);
      }
      const saved = saveEarned(
        db,
        userId,
        connectionId,
        { provider: "xbox", setId, loadedUpdatedAt: set.sourceUpdatedAt },
        english.map(({ id, earned: has, earnedAt, rate }) => ({
          achievementId: id,
          earned: has,
          earnedAt,
          rate,
        })),
        now(),
      );
      if (saved) {
        saveSummaryCounts(db, userId, connectionId, setId, {
          earned,
          total: english.length,
          progress: english.length === 0 ? 0 : Math.floor((earned * 100) / english.length),
        });
      }
    } catch (error) {
      if (error instanceof PermanentJobError) throw error;
      if (error instanceof XboxSignInError) {
        keys.markXboxRefused(error.kind, error.fingerprint);
        return failed(error.message);
      }
      const last = job.attempt >= job.maxAttempts && !job.signal.aborted;
      if (last) setListState(db, userId, connectionId, [setId], "failed");
      if (!last && error instanceof XboxRateLimitError && error.retryAfterMs !== undefined) {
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
   * What the person has takes one request, and none when Epic counts nothing. The shared
   * descriptions are asked for once per server, and again for someone who played on since their
   * list was loaded, or who has an achievement the server doesn't know.
   */
  async function loadEpic(
    row: ConnectionRow & { externalId: string },
    setId: string,
    job: JobContext,
  ): Promise<void> {
    const { userId, id: connectionId } = row;
    if (BLOCKED.includes(row.status)) {
      setListState(db, userId, connectionId, [setId], "failed");
      return;
    }
    const set = findSetToLoad(db, userId, connectionId, setId);
    if (!set || set.version === "") return;
    if (!isListStale(set)) {
      setListState(db, userId, connectionId, [setId], "ready");
      return;
    }
    if (!canAfford("epic", set)) {
      setListState(db, userId, connectionId, [setId], "waiting");
      return;
    }
    const counts = parseEpicSummaryKey(set.sourceUpdatedAt);
    const playedOn =
      set.loaded && parseEpicSummaryKey(set.loadedUpdatedAt).minutes !== counts.minutes;
    try {
      await asEpicUser(row, async (session) => {
        const unlocked =
          counts.unlocked === 0
            ? new Map<string, Date | null>()
            : await epic.unlocked(session, row.externalId, setId, job.signal);
        // Kept, it would wipe the person's progress.
        if (counts.unlocked > 0 && unlocked.size === 0) {
          throw new EpicError("no unlocked achievements for a game that has some");
        }
        const stored = new Set(
          listSetDefinitions(db, "epic", setId).map(({ achievementId }) => achievementId),
        );
        const isKnown =
          findSetVersion(db, "epic", setId) !== undefined &&
          [...unlocked.keys()].every((id) => stored.has(id));
        const rates = new Map<string, number | null>();
        let ids = stored;
        if (!isKnown || playedOn) {
          const english = await epic.achievements(setId, "en", job.signal);
          // The list is everyone's: an empty answer must not take it from them.
          if (english.length === 0 && (stored.size > 0 || unlocked.size > 0)) {
            throw new EpicError("an empty list for a game with achievements");
          }
          const russian =
            english.length === 0 ? [] : await epic.achievements(setId, "ru", job.signal);
          saveEpicDefinitions(setId, english, russian);
          recountSet(db, "epic", setId);
          for (const { id, rate } of english) rates.set(id, rate);
          ids = new Set(rates.keys());
        }
        const saved = saveEarned(
          db,
          userId,
          connectionId,
          { provider: "epic", setId, loadedUpdatedAt: set.sourceUpdatedAt },
          [...ids].map((id) => ({
            achievementId: id,
            earned: unlocked.has(id),
            earnedAt: unlocked.get(id) ?? null,
            rate: rates.get(id) ?? null,
          })),
          now(),
        );
        if (!saved) return;
        const earned = [...ids].filter((id) => unlocked.has(id)).length;
        saveSummaryCounts(db, userId, connectionId, setId, {
          earned,
          total: ids.size,
          progress: ids.size === 0 ? 0 : Math.floor((earned * 100) / ids.size),
        });
      });
    } catch (error) {
      const last = job.attempt >= job.maxAttempts && !job.signal.aborted;
      if (last || error instanceof PermanentJobError) {
        setListState(db, userId, connectionId, [setId], "failed");
      }
      throw error;
    }
  }

  function saveEpicDefinitions(
    setId: string,
    english: EpicAchievement[],
    russian: EpicAchievement[],
  ): void {
    const ruById = new Map(russian.map((item) => [item.id, item]));
    saveDefinitions(
      db,
      "epic",
      { setId, service: "", version: EPIC_LIST_VERSION, hasGroups: false },
      [],
      english.map((item, position): NewAchievement => {
        const ru = ruById.get(item.id);
        const iconKey = item.iconUrl === null ? undefined : trophyIconKey(item.iconUrl);
        return {
          achievementId: item.id,
          position,
          groupId: null,
          type: null,
          hidden: item.hidden,
          nameEn: item.name,
          // Epic answers in English where a game has no Russian text.
          nameRu: textOr(ru?.name, item.name),
          detailEn: item.detail,
          detailRu: textOr(ru?.detail, item.detail),
          iconUrl: iconKey === undefined ? null : item.iconUrl,
          iconKey: iconKey ?? null,
          points: item.points,
        };
      }),
      now(),
    );
  }

  function saveXboxDefinitions(
    set: SetToLoad,
    english: XboxAchievement[],
    russian: XboxAchievement[],
    version: string,
  ): void {
    const ruById = new Map(russian.map((item) => [item.id, item]));
    saveDefinitions(
      db,
      "xbox",
      { setId: set.setId, service: set.service, version, hasGroups: false },
      [],
      english.map((item, position): NewAchievement => {
        const ru = ruById.get(item.id);
        const iconKey = item.iconUrl === null ? undefined : trophyIconKey(item.iconUrl);
        return {
          achievementId: item.id,
          position,
          groupId: null,
          type: null,
          hidden: item.hidden,
          nameEn: item.name,
          // Microsoft answers in English where a game has no Russian text.
          nameRu: textOr(ru?.name, item.name),
          detailEn: item.detail,
          detailRu: textOr(ru?.detail, item.detail),
          iconUrl: iconKey === undefined ? null : item.iconUrl,
          iconKey: iconKey ?? null,
          points: item.points,
        };
      }),
      now(),
    );
  }

  async function saveSteamDefinitions(
    apiKey: string,
    set: SetToLoad,
    signal: AbortSignal,
  ): Promise<void> {
    const english = await steam.achievementSchema(apiKey, set.setId, "english", signal);
    // Kept as this version's list, an empty answer would leave the game without one until
    // the developer changes it. A retry asks again.
    if (english.length === 0) throw new SteamError("empty schema");
    const russian = await steam.achievementSchema(apiKey, set.setId, "russian", signal);
    const ruById = new Map(russian.map((item) => [item.id, item]));
    const toRow = (item: SteamAchievementDefinition, position: number): NewAchievement => {
      const ru = ruById.get(item.id);
      const iconKey = item.iconUrl === null ? undefined : trophyIconKey(item.iconUrl);
      return {
        achievementId: item.id,
        position,
        groupId: null,
        type: null,
        hidden: item.hidden,
        nameEn: item.name,
        nameRu: textOr(ru?.name, item.name),
        detailEn: item.detail,
        detailRu: textOr(ru?.detail, item.detail),
        iconUrl: iconKey === undefined ? null : item.iconUrl,
        iconKey: iconKey ?? null,
      };
    };
    saveDefinitions(
      db,
      "steam",
      { setId: set.setId, service: "", version: set.version, hasGroups: false },
      [],
      english.map(toRow),
      now(),
    );
  }

  /**
   * The text of hidden achievements the person earned and the server doesn't know yet. Steam
   * gives it only in its summaries, which name an achievement but don't give its ID.
   */
  async function saveHiddenDetails(
    apiKey: string,
    steamId: string,
    setId: string,
    earned: SteamPlayerAchievement[],
    signal: AbortSignal,
  ): Promise<void> {
    const has = new Set(earned.filter((item) => item.earned).map(({ id }) => id));
    const missing = listSetDefinitions(db, "steam", setId).filter(
      (item) =>
        item.hidden &&
        has.has(item.achievementId) &&
        item.iconUrl !== null &&
        (item.detailEn === "" || item.detailRu === ""),
    );
    if (missing.length === 0) return;
    const textsIn = async (language: SteamLanguage) =>
      new Map(
        (await steam.earnedTexts(apiKey, steamId, setId, language, signal)).map((text) => [
          textKey(text.name, text.iconFile),
          text.detail,
        ]),
      );
    const english = await textsIn("english");
    const russian = await textsIn("russian");
    const details = missing.flatMap((item): AchievementDetail[] => {
      const icon = fileName(item.iconUrl ?? "");
      const detailEn = english.get(textKey(item.nameEn, icon)) ?? "";
      const detailRu = russian.get(textKey(item.nameRu, icon)) ?? detailEn;
      return detailEn === "" && detailRu === ""
        ? []
        : [{ achievementId: item.achievementId, detailEn, detailRu }];
    });
    saveDetails(db, "steam", setId, details);
  }

  async function saveSetDefinitions(
    npsso: string,
    ref: PsnSetRef,
    set: { version: string; hasGroups: boolean },
    signal: AbortSignal,
  ): Promise<void> {
    const english = await psn.trophyDefinitions(npsso, ref, "en", signal);
    const russian = await psn.trophyDefinitions(npsso, ref, "ru", signal);
    const groupsEn = set.hasGroups ? await psn.trophyGroups(npsso, ref, "en", signal) : [];
    const groupsRu = set.hasGroups ? await psn.trophyGroups(npsso, ref, "ru", signal) : [];

    const ruById = new Map(russian.map((trophy) => [trophy.trophyId, trophy]));
    const ruGroups = new Map(groupsRu.map(({ groupId, name }) => [groupId, name]));
    const toRow = (trophy: PsnTrophyDefinition): NewAchievement => {
      const ru = ruById.get(trophy.trophyId);
      const iconKey = trophy.iconUrl === null ? undefined : trophyIconKey(trophy.iconUrl);
      return {
        achievementId: String(trophy.trophyId),
        position: trophy.trophyId,
        groupId: trophy.groupId,
        type: trophy.type,
        hidden: trophy.hidden,
        nameEn: trophy.name,
        // Sony answers in English where a game has no Russian text.
        nameRu: textOr(ru?.name, trophy.name),
        detailEn: trophy.detail,
        detailRu: textOr(ru?.detail, trophy.detail),
        // Only Sony's own file host is kept: whatever else an answer says is never fetched.
        iconUrl: iconKey === undefined ? null : trophy.iconUrl,
        iconKey: iconKey ?? null,
      };
    };
    saveDefinitions(
      db,
      "psn",
      { setId: ref.setId, service: ref.service, version: set.version, hasGroups: set.hasGroups },
      groupsEn.map(({ groupId, name }, position) => ({
        groupId,
        position,
        nameEn: name,
        nameRu: textOr(ruGroups.get(groupId), name),
      })),
      english.map(toRow),
      now(),
    );
  }

  function shownState(set: GameAchievementSet, blocked: boolean): AchievementListState {
    if (set.loaded) return "ready";
    if (blocked) return "unavailable";
    if (set.state === "waiting" || set.version === "") return "waiting";
    if (set.state === "failed") return "failed";
    return "loading";
  }

  /**
   * What the game page shows. Opening it puts the game's lists that are missing or behind at the
   * front of the queue, within the day's limit.
   */
  function forGame(userId: string, gameId: string, language: AchievementLanguage) {
    const sets = listGameSets(db, userId, gameId);
    // Epic only tells by the list itself whether a game has achievements, and most have none:
    // until it has come, only an unlocked one says that there is something to show.
    const isShown = (set: GameAchievementSet) =>
      set.provider !== "epic" ||
      set.total > 0 ||
      parseEpicSummaryKey(set.sourceUpdatedAt).unlocked > 0;

    const blockedSet = (set: GameAchievementSet) =>
      isUnavailable(set.provider) || BLOCKED.includes(set.connectionStatus);
    // Steam's requests are the only ones with no daily limit to count against.
    const affordable = (set: GameAchievementSet) =>
      set.state === "queued" || canAfford(set.provider, set);
    const due: GameAchievementSet[] = [];
    const outOfRequests = new Set<string>();
    for (const set of sets) {
      if (blockedSet(set) || set.version === "" || !isListStale(set)) continue;
      if (set.state === "failed") continue;
      // Already queued: moved to the front, unless it is pausing after a failure.
      if (affordable(set)) due.push(set);
      else outOfRequests.add(`${set.connectionId}:${set.setId}`);
    }
    for (const set of due) enqueue(userId, set.connectionId, [set.setId], true);
    const queued = new Set(due.map(({ connectionId, setId }) => `${connectionId}:${setId}`));

    return {
      sets: sets.filter(isShown).map((set): AchievementSet => {
        const isQueued = queued.has(`${set.connectionId}:${set.setId}`) || set.state === "queued";
        const known = outOfRequests.has(`${set.connectionId}:${set.setId}`) ? "waiting" : set.state;
        const state = shownState({ ...set, state: isQueued ? "queued" : known }, blockedSet(set));
        return {
          id: set.setId,
          provider: set.provider,
          name: set.name,
          platform: set.platform,
          earned: set.earned,
          total: set.total,
          state,
          refreshing: state === "ready" && isQueued,
          groups: state === "ready" ? groupsOf(userId, set, language) : [],
        };
      }),
    };
  }

  function groupsOf(userId: string, set: GameAchievementSet, language: AchievementLanguage) {
    const { groups, achievements } = listSetAchievements(
      db,
      userId,
      set.connectionId,
      set.provider,
      set.setId,
    );
    const ru = language === "ru";
    const items = achievements.map((row) => ({
      groupId: row.groupId,
      item: {
        id: row.achievementId,
        type: trophyType(row.type),
        hidden: row.hidden,
        name: ru ? row.nameRu : row.nameEn,
        // Steam tells a hidden achievement's text only to those who earned it. Someone else on the
        // server may have, but the text stays theirs to read.
        detail:
          set.provider === "steam" && row.hidden && !row.earned
            ? ""
            : ru
              ? row.detailRu
              : row.detailEn,
        iconUrl: row.iconKey === null ? null : `/api/connections/trophy-icon/${row.iconKey}`,
        earned: row.earned,
        earnedAt: row.earnedAt?.toISOString() ?? null,
        rate: row.earnedRate,
        points: row.points,
      },
    }));
    // The game's own trophies first and without a heading, then each expansion in Sony's order.
    const order = [
      { groupId: "default", name: null },
      ...groups
        .filter(({ groupId }) => groupId !== "default")
        .map(({ groupId, nameEn, nameRu }) => ({ groupId, name: ru ? nameRu : nameEn })),
    ];
    const known = new Set(order.map(({ groupId }) => groupId));
    return order
      .map(({ groupId, name }) => ({
        id: groupId,
        name,
        achievements: items
          .filter((entry) =>
            groupId === "default"
              ? entry.groupId === null || entry.groupId === "default" || !known.has(entry.groupId)
              : entry.groupId === groupId,
          )
          .map(({ item }) => item),
      }))
      .filter(({ achievements: list }) => list.length > 0);
  }

  return { queueChanged, load, forGame };
}

export type Achievements = ReturnType<typeof createAchievements>;
