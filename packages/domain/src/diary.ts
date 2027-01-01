import type { LibraryStatus } from "./library.js";
import { localDate } from "./connections.js";
import { trophySetPlatforms } from "./psn.js";

export type PlaythroughResult = "playing" | "completed" | "dropped";

/** What the person played on a day, from two totals the service reported a sync apart. */
export interface DailyPlay {
  date: string;
  minutes: number;
}

export interface PlaySnapshot {
  /** The person's calendar day the snapshot tells of. */
  date: string;
  minutes: number;
  takenAt: Date;
  /** The game's latest start by then, as the service says; empty if it says nothing. */
  lastPlayedAt?: Date | null | undefined;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A session ended at 00:20 was the evening before: a gaming day ends at 04:00. */
const SESSION_DAY_ENDS = 4 * HOUR_MS;
/** A snapshot taken in the morning tells of the evening before; in the afternoon, of that day. */
const SNAPSHOT_TELLS_OF_TODAY_FROM = 12;

const sessionDay = (moment: Date, timeZone: string) =>
  localDate(new Date(moment.getTime() - SESSION_DAY_ENDS), timeZone);

const hourFormats = new Map<string, Intl.DateTimeFormat>();

function hourIn(moment: Date, timeZone: string): number {
  let format = hourFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" });
    hourFormats.set(timeZone, format);
  }
  const hour = format.formatToParts(moment).find((part) => part.type === "hour")?.value;
  return Number(hour);
}

/**
 * The day a snapshot is filed under: the day it tells of. The nightly sync runs in the small hours
 * of the server's clock, whatever the person's zone, so the hour alone cannot tell; but a morning
 * snapshot always closes the evening before. Two snapshots of one day then never overwrite each
 * other's evening.
 */
export function snapshotDay(takenAt: Date, timeZone: string): string {
  return hourIn(takenAt, timeZone) < SNAPSHOT_TELLS_OF_TODAY_FROM
    ? localDate(new Date(takenAt.getTime() - DAY_MS), timeZone)
    : localDate(takenAt, timeZone);
}

/**
 * Play between two neighbouring snapshots of one game, told without a time zone: the minutes
 * added, the moment of the later snapshot, and the game's start when it falls between the two.
 */
export interface PlayChange {
  takenAt: Date;
  minutes: number;
  startedAt: Date | null;
}

/**
 * The game's last start, if it came between the two snapshots. One at the very moment of the later
 * snapshot is no start: Epic Games tells none, so its sync only notes when it noticed the play.
 */
function startedBetween(before: PlaySnapshot, after: PlaySnapshot): Date | null {
  const started = after.lastPlayedAt;
  return started && started > before.takenAt && started < after.takenAt ? started : null;
}

/**
 * The day play belongs to. The service gives only totals, so it is the gaming day the game was
 * last started, when that start falls between the two snapshots; otherwise the day the later
 * snapshot tells of. A gap of several days is never split.
 */
export function changeDay(
  change: Pick<PlayChange, "takenAt" | "startedAt">,
  timeZone: string,
): string {
  return change.startedAt
    ? sessionDay(change.startedAt, timeZone)
    : snapshotDay(change.takenAt, timeZone);
}

/** The day the play between two snapshots belongs to: see `changeDay`. */
export function playDay(before: PlaySnapshot, after: PlaySnapshot, timeZone: string): string {
  return changeDay({ takenAt: after.takenAt, startedAt: startedBetween(before, after) }, timeZone);
}

/**
 * The play between neighbouring snapshots of one game. The first snapshot has nothing before it
 * and gives nothing; a total that went down (a refund, a reset) is not play.
 */
export function playChanges(snapshots: readonly PlaySnapshot[]): PlayChange[] {
  const sorted = [...snapshots].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const changes: PlayChange[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const before = sorted[i - 1];
    const after = sorted[i];
    if (!before || !after) continue;
    const minutes = after.minutes - before.minutes;
    if (minutes > 0) {
      changes.push({ takenAt: after.takenAt, minutes, startedAt: startedBetween(before, after) });
    }
  }
  return changes;
}

/** The minutes between neighbouring snapshots of one game, each on the day it was played. */
export function dailyPlay(snapshots: PlaySnapshot[], timeZone = "UTC"): DailyPlay[] {
  return playChanges(snapshots).map((change) => ({
    date: changeDay(change, timeZone),
    minutes: change.minutes,
  }));
}

/** A snapshot of one game's total from one service, as stored. */
export interface TrackSnapshot extends PlaySnapshot {
  /** The game's latest start as the service says now, for snapshots from before each kept one. */
  itemLastPlayedAt?: Date | null | undefined;
}

/**
 * The play of one game from one service. A snapshot from before starts were kept borrows the
 * game's latest start, which can only belong to the latest gap.
 */
export function trackChanges(
  snapshots: readonly PlaySnapshot[],
  itemLastPlayedAt: Date | null | undefined,
): PlayChange[] {
  const sorted = snapshots
    .map((snapshot) => ({ ...snapshot }))
    .sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const last = sorted.at(-1);
  if (last && !last.lastPlayedAt) last.lastPlayedAt = itemLastPlayedAt;
  return playChanges(sorted);
}

/**
 * The minutes each game's snapshots tell of, on the day they were played. `trackOf` names the
 * game as one service knows it: snapshots of two services or two accounts are never neighbours.
 */
export function trackPlay<T extends TrackSnapshot>(
  rows: readonly T[],
  trackOf: (row: T) => string,
  timeZone: string,
): (DailyPlay & { row: T })[] {
  const tracks = new Map<string, { snapshots: PlaySnapshot[]; row: T }>();
  for (const row of rows) {
    const key = trackOf(row);
    const track = tracks.get(key) ?? { snapshots: [], row };
    track.snapshots.push(row);
    track.row = row;
    tracks.set(key, track);
  }
  return [...tracks.values()].flatMap(({ snapshots, row }) =>
    trackChanges(snapshots, row.itemLastPlayedAt).map((change) => ({
      row,
      date: changeDay(change, timeZone),
      minutes: change.minutes,
    })),
  );
}

export interface PlaythroughOrderRow {
  id: string;
  startedOn: string | null;
  createdAt: Date;
}

/**
 * Playthroughs from the first: by the day they started, and those with no known start after the
 * dated ones, in the order they were entered. The number is never stored, so editing a date
 * renumbers them by itself.
 */
export function orderPlaythroughs<T extends PlaythroughOrderRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.startedOn !== null && b.startedOn !== null && a.startedOn !== b.startedOn) {
      return a.startedOn.localeCompare(b.startedOn);
    }
    if (a.startedOn === null && b.startedOn !== null) return 1;
    if (a.startedOn !== null && b.startedOn === null) return -1;
    return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
  });
}

export interface PlaythroughState {
  id: string;
  result: PlaythroughResult;
  startedOn: string | null;
  finishedOn: string | null;
  /** The day a status change opened or closed it; empty once the person edited it. */
  autoOn: string | null;
  /** The person's day the playthrough was created on. */
  createdOn: string;
}

/** What a status change does to the playthroughs, decided before anything is written. */
export type PlaythroughStep =
  | { kind: "open" }
  | { kind: "close"; id: string; result: Exclude<PlaythroughResult, "playing"> }
  | { kind: "reopen"; id: string }
  | { kind: "delete"; id: string }
  /** Nothing to open or close, so the change goes to the history on its own. */
  | { kind: "record" }
  | { kind: "none" };

/**
 * "Playing" starts a playthrough, "completed" and "dropped" end the running one. A change taken
 * back on the same day undoes what it did to the playthroughs, so that a few stray clicks on the
 * status leave no trail of empty playthroughs behind.
 */
export function planPlaythroughStep(
  status: LibraryStatus,
  playthroughs: PlaythroughState[],
  today: string,
): PlaythroughStep {
  const open = playthroughs.find((p) => p.result === "playing");

  if (status === "playing") {
    if (open) return { kind: "none" };
    const closedToday = playthroughs.find((p) => p.autoOn === today && p.finishedOn === today);
    return closedToday ? { kind: "reopen", id: closedToday.id } : { kind: "open" };
  }
  if (status === "completed" || status === "dropped") {
    return open ? { kind: "close", id: open.id, result: status } : { kind: "record" };
  }
  // Only one created today with a start a status could have given it: a playthrough of weeks
  // that a status reopened today carries today's mark too, and so does one the person entered
  // today with an earlier start, and both must survive.
  if (
    open?.autoOn === today &&
    open.createdOn === today &&
    open.startedOn !== null &&
    open.startedOn >= playWindowStart(today)
  ) {
    return { kind: "delete", id: open.id };
  }
  return { kind: "none" };
}

/** How far back play counts as part of a playthrough a status opens today. */
const PLAY_BEFORE_STATUS_DAYS = 7;

/** The first day whose play can belong to a playthrough a status opens today. */
export function playWindowStart(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - (PLAY_BEFORE_STATUS_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * The day a playthrough a status opens today starts on: the first day of play in the week up to
 * today, as the person often marks a game as playing a day or two after starting it. Older play,
 * and play up to the day the last playthrough ended, belongs to earlier playthroughs.
 */
export function playthroughStart(
  today: string,
  playedOn: string[],
  playthroughs: { finishedOn: string | null }[],
): string {
  const after = playthroughs.reduce(
    (last, { finishedOn }) => (finishedOn !== null && finishedOn > last ? finishedOn : last),
    "",
  );
  const from = playWindowStart(today);
  return playedOn.reduce(
    (start, day) => (day >= from && day > after && day < start ? day : start),
    today,
  );
}

/**
 * Whether a game got its hours after the sync at `previousAt`: it has some, and its last start
 * comes after that sync. A start from before says the hours are older than the tracking.
 */
export function startedSince(
  game: { minutes: number; lastPlayedAt: Date | null },
  previousAt: Date,
): boolean {
  return game.minutes > 0 && game.lastPlayedAt !== null && game.lastPlayedAt > previousAt;
}

/** Platforms of a trophy set as PlayStation names them, against the catalog's own names. */
const PSN_PLATFORMS: Record<string, string> = {
  PS5: "ps5",
  PS4: "ps4--1",
  PS3: "ps3",
  PSVITA: "psvita",
  PSPC: "win",
};

export interface PlaySource {
  provider: "steam" | "psn" | "xbox" | "epic";
  /** The platform of a trophy set, for PlayStation. */
  platform?: string | undefined;
}

/**
 * Where a new playthrough most likely happens, as a catalog platform. A game from one service on
 * one platform says it; one from both, or from none, does not, and the person picks.
 */
export function defaultPlatform(sources: PlaySource[]): string | null {
  const slugs = new Set(
    sources.flatMap(({ provider, platform }) => {
      if (provider === "steam" || provider === "epic") return ["win"];
      // One Xbox account covers the consoles and the PC alike, and says nothing of which it was.
      if (provider === "xbox") return [];
      // A set shared by two consoles names both, as in "PS4,PS5".
      return trophySetPlatforms(platform ?? "").flatMap((name) => {
        const slug = PSN_PLATFORMS[name];
        return slug === undefined ? [] : [slug];
      });
    }),
  );
  const [only] = slugs;
  return slugs.size === 1 && only !== undefined ? only : null;
}

/** Whole days from the start to the end of a playthrough, the start day counting as the first. */
export function playthroughDays(startedOn: string, finishedOn: string): number {
  const start = Date.parse(`${startedOn}T00:00:00Z`);
  const end = Date.parse(`${finishedOn}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}
