import type { AchievementSet, AchievementListState } from "@mainquest/contracts";
import {
  countUsage,
  findConnection,
  findSetToLoad,
  findSetVersion,
  listGameSets,
  listSetAchievements,
  listSetsToLoad,
  saveDefinitions,
  saveEarned,
  setListState,
} from "@mainquest/db";
import type { ConnectionStatus, Db, GameAchievementSet, NewAchievement } from "@mainquest/db";
import {
  achievementListCost,
  isListStale,
  listsToLoad,
  localDate,
  PSN_DAILY_REQUESTS,
} from "@mainquest/domain";
import type { AchievementLanguage } from "@mainquest/domain";
import { PsnPrivateError, PsnTokenError } from "../../providers/psn.js";
import type { PsnClient, PsnSetRef, PsnTrophyDefinition } from "../../providers/psn.js";
import { trophyIconKey } from "../../providers/trophy-icons.js";
import type { KeyStore } from "../admin/keys.js";
import { PermanentJobError } from "../jobs/index.js";
import type { JobContext, Jobs } from "../jobs/index.js";

// A sign-in can come in the middle of a list: two more requests on top of the list's own.
const SIGN_IN_COST = 2;

// The connection can't load anything until the person or the admin does something.
const BLOCKED: ConnectionStatus[] = [
  "private",
  "not_found",
  "no_key",
  "key_expired",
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
  keys: Pick<KeyStore, "psn" | "psnToken" | "markPsnRefused">;
  jobs: Pick<Jobs, "enqueue">;
  now: () => Date;
  serverTimeZone: string;
}

/**
 * Trophy lists, one set at a time. Sony counts every request the server makes, so the shared
 * descriptions are asked for once per version of a set, the person's own part only when the set
 * changed, and the whole server stops for the day at a fixed number of requests.
 */
export function createAchievements({
  db,
  psn,
  keys,
  jobs,
  now,
  serverTimeZone,
}: AchievementsOptions) {
  const today = () => localDate(now(), serverTimeZone);
  const requestsLeft = () => PSN_DAILY_REQUESTS - countUsage(db, "psn", today());
  const isRefused = () => keys.psnToken(now())?.refused ?? false;

  const costOf = (set: { setId: string; version: string; hasGroups: boolean }) =>
    achievementListCost(findSetVersion(db, "psn", set.setId) !== set.version, set.hasGroups) +
    SIGN_IN_COST;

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
    // A set known only from before the server kept versions waits for its next sync.
    const sets = listsToLoad(
      listSetsToLoad(db, userId, connectionId).filter(({ version }) => version !== ""),
    );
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
    if (row?.provider !== "psn" || row.externalId === null) return;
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
    const refused = isRefused() || keys.psn() === undefined;
    const sets = listGameSets(db, userId, gameId).filter(({ provider }) => provider === "psn");

    const blockedSet = (set: GameAchievementSet) =>
      refused || BLOCKED.includes(set.connectionStatus);
    const due: GameAchievementSet[] = [];
    const outOfRequests = new Set<string>();
    for (const set of sets) {
      if (blockedSet(set) || set.version === "" || !isListStale(set)) continue;
      if (set.state === "failed") continue;
      // Already queued: moved to the front, unless it is pausing after a failure.
      if (set.state === "queued" || requestsLeft() >= costOf(set)) due.push(set);
      else outOfRequests.add(set.setId);
    }
    for (const set of due) enqueue(userId, set.connectionId, [set.setId], true);
    const queued = new Set(due.map(({ connectionId, setId }) => `${connectionId}:${setId}`));

    return {
      sets: sets.map((set): AchievementSet => {
        const isQueued = queued.has(`${set.connectionId}:${set.setId}`) || set.state === "queued";
        const known = outOfRequests.has(set.setId) ? "waiting" : set.state;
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
        detail: ru ? row.detailRu : row.detailEn,
        iconUrl: row.iconKey === null ? null : `/api/connections/trophy-icon/${row.iconKey}`,
        earned: row.earned,
        earnedAt: row.earnedAt?.toISOString() ?? null,
        rate: row.earnedRate,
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
