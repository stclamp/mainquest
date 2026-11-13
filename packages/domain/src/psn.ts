// PSN allows 3 to 16 letters, digits, dashes and underscores, starting with a letter.
const ONLINE_ID = /^[A-Za-z][\w-]{2,15}$/u;

/** Undefined when the text can't be a PSN Online ID, so the person learns that before any request. */
export function parsePsnId(input: string): string | undefined {
  const text = input.trim();
  return ONLINE_ID.test(text) ? text : undefined;
}

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/u;

/** Whole minutes in an ISO 8601 duration such as `PT31H11M28S`; 0 for anything else. */
export function durationMinutes(duration: string): number {
  const parts = DURATION.exec(duration);
  if (!parts) return 0;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = parts;
  const total = Number(days) * 1440 + Number(hours) * 60 + Number(minutes) + Number(seconds) / 60;
  return Math.floor(total);
}

/** One entry of the list of games played on PS4 and PS5, the only list that has hours. */
export interface PsnPlayedTitle {
  titleId: string;
  conceptId: string;
  name: string;
  minutes: number;
  lastPlayedAt: Date | null;
}

export interface TrophyCounts {
  bronze: number;
  silver: number;
  gold: number;
  platinum: number;
}

/** A set of trophies, which every PlayStation game since the PS3 has. */
export interface PsnTrophySet {
  setId: string;
  name: string;
  platform: string;
  /** `trophy` for PS3, PS4 and Vita sets, `trophy2` for PS5 ones; every later question needs it. */
  service: string;
  /** Changes when the set itself does, as when an expansion adds trophies. */
  version: string;
  hasGroups: boolean;
  /** Changes whenever the person earns a trophy of the set. */
  updatedAt: string | null;
  progress: number;
  earned: TrophyCounts;
  defined: TrophyCounts;
}

export interface PsnGame {
  externalId: string;
  name: string;
  minutes: number;
  lastPlayedAt: Date | null;
  /** Without hours there is nothing to keep a daily history of. */
  hasPlaytime: boolean;
}

export interface PsnTrophySummary {
  externalId: string;
  setId: string;
  name: string;
  platform: string;
  earned: number;
  total: number;
  progress: number;
  platinum: boolean;
  service: string;
  version: string;
  hasGroups: boolean;
  sourceUpdatedAt: string | null;
}

export const conceptItemId = (conceptId: string) => `concept:${conceptId}`;
export const trophyItemId = (setId: string) => `trophy:${setId}`;

const countAll = ({ bronze, silver, gold, platinum }: TrophyCounts) =>
  bronze + silver + gold + platinum;

/**
 * Both lists as one library. The PS4 and PS5 entries of a game share a concept and become one
 * game with their hours added up. A set of trophies goes with the game Sony links it to
 * (`setOwners`, by set); the rest — PS3 and Vita games — are games of their own, without hours.
 * Names are no help here: a set is often named after another edition than the game.
 */
export function mergePsnLibrary(
  played: PsnPlayedTitle[],
  sets: PsnTrophySet[],
  setOwners: Map<string, string>,
): { games: PsnGame[]; trophies: PsnTrophySummary[] } {
  const games = new Map<string, PsnGame>();
  for (const title of played) {
    const externalId = conceptItemId(title.conceptId);
    const known = games.get(externalId);
    if (!known) {
      games.set(externalId, {
        externalId,
        name: title.name,
        minutes: title.minutes,
        lastPlayedAt: title.lastPlayedAt,
        hasPlaytime: true,
      });
      continue;
    }
    known.minutes += title.minutes;
    if (title.lastPlayedAt && (!known.lastPlayedAt || title.lastPlayedAt > known.lastPlayedAt)) {
      known.lastPlayedAt = title.lastPlayedAt;
    }
  }

  const trophies: PsnTrophySummary[] = [];
  for (const set of sets) {
    const owner = setOwners.get(set.setId);
    let externalId = owner !== undefined && games.has(owner) ? owner : undefined;
    if (externalId === undefined) {
      externalId = trophyItemId(set.setId);
      games.set(externalId, {
        externalId,
        name: set.name,
        minutes: 0,
        lastPlayedAt: null,
        hasPlaytime: false,
      });
    }
    trophies.push({
      externalId,
      setId: set.setId,
      name: set.name,
      platform: set.platform,
      earned: countAll(set.earned),
      total: countAll(set.defined),
      progress: set.progress,
      platinum: set.earned.platinum > 0,
      service: set.service,
      version: set.version,
      hasGroups: set.hasGroups,
      sourceUpdatedAt: set.updatedAt,
    });
  }
  return { games: [...games.values()], trophies };
}

/** Sony bans accounts that ask too often, so a connection syncs once a day at most. */
export const PSN_SYNC_GAP_MS = 24 * 60 * 60_000;

/**
 * How much earlier than the full day a background sync may run. Syncs queue up one after
 * another at night, so tonight's turn can come a few minutes before yesterday's did.
 */
export const PSN_SYNC_SLACK_MS = 60 * 60_000;

/** When the connection may sync again; undefined when it may now. */
export function nextPsnSyncAt(syncedAt: Date | null, now: Date): Date | undefined {
  if (syncedAt === null) return undefined;
  const next = new Date(syncedAt.getTime() + PSN_SYNC_GAP_MS);
  return next > now ? next : undefined;
}

/** NPSSO tokens last about 60 days; whether using one extends it is not known. */
export const NPSSO_LIFETIME_DAYS = 60;
/** How early the admin is told the token is about to run out. */
export const NPSSO_WARNING_DAYS = 7;

const DAY_MS = 24 * 60 * 60_000;

export function npssoExpiresAt(savedAt: Date): Date {
  return new Date(savedAt.getTime() + NPSSO_LIFETIME_DAYS * DAY_MS);
}

/** Whether the admin should be told to renew the token by now. */
export function isNpssoRunningOut(savedAt: Date, now: Date): boolean {
  return npssoExpiresAt(savedAt).getTime() - now.getTime() <= NPSSO_WARNING_DAYS * DAY_MS;
}

/**
 * The platforms of a trophy set as PlayStation writes them, as in "PS5,PSPC". A set shared with the
 * PC version names "PSPC" too, but a set that came through a PlayStation account was played on the
 * console, so the PC only counts when it is the set's one platform.
 */
export function trophySetPlatforms(platform: string): string[] {
  const names = platform
    .split(",")
    .map((name) => name.trim().toUpperCase())
    .filter(Boolean);
  const consoles = names.filter((name) => name !== "PSPC");
  return consoles.length > 0 ? consoles : names;
}
