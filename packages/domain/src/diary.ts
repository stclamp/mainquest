import type { LibraryStatus } from "./library.js";
import { trophySetPlatforms } from "./psn.js";

export type PlaythroughResult = "playing" | "completed" | "dropped";

/** What the person played on a day, from two totals the service reported a sync apart. */
export interface DailyPlay {
  date: string;
  minutes: number;
}

/**
 * The minutes between neighbouring snapshots of one game, filed under the later day. A day the
 * sync missed folds into the next one: the service only ever gives a total, so there is no
 * telling how the gap split. The first snapshot has nothing before it and gives nothing.
 */
export function dailyPlay(snapshots: { date: string; minutes: number }[]): DailyPlay[] {
  const sorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const days: DailyPlay[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const before = sorted[i - 1];
    const after = sorted[i];
    if (!before || !after) continue;
    const minutes = after.minutes - before.minutes;
    // A total that went down (a refund, a reset) is not play.
    if (minutes > 0) days.push({ date: after.date, minutes });
  }
  return days;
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
  // Only one that also started today: a playthrough of weeks that a status reopened today
  // carries today's mark too, and it must survive.
  if (open?.autoOn === today && open.startedOn === today) {
    return { kind: "delete", id: open.id };
  }
  return { kind: "none" };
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
  provider: "steam" | "psn";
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
      if (provider === "steam") return ["win"];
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
