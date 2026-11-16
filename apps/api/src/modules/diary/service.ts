import type {
  DiaryNote,
  FeedDay,
  FeedItem,
  LibraryStatus,
  Playthrough,
} from "@mainquest/contracts";
import { FEED_FOLD_OVER, FEED_PAGE_DAYS, STRIP_DAYS } from "@mainquest/contracts";
import {
  addImportedCount,
  changeDiaryEntry,
  changePlaythrough,
  findDiaryEntry,
  findEntryRef,
  findFeedStart,
  findFirstSnapshotDay,
  findGame,
  findPlaythrough,
  getUserSetting,
  insertActivity,
  insertDiaryEntry,
  insertPlaythrough,
  listFeedActivity,
  listFeedEarned,
  listFeedNotes,
  listFeedPlaythroughs,
  listFeedSnapshots,
  listCompletedSets,
  listGamesPlaythroughs,
  listPlaythroughs,
  removeDiaryEntry,
  removePlaythrough,
  replaceDayRating,
  sumNoteMinutes,
} from "@mainquest/db";
import type { Db, DiaryEntryRow, DiaryFields, GamePlatform, PlaythroughRow } from "@mainquest/db";
import {
  dailyPlay,
  defaultPlatform,
  groupDayByGame,
  localDate,
  orderPlaythroughs,
  planPlaythroughStep,
  playthroughDays,
  playthroughStart,
  playWindowStart,
} from "@mainquest/domain";
import type { AchievementLanguage, PlaySnapshot, PlaySource } from "@mainquest/domain";
import { imageUrl } from "../catalog/service.js";
import type { ImportRecords } from "../connections/imports.js";

/** The farthest-ahead zone there is: a day there has begun everywhere it is going to. */
const EARLIEST_ZONE = "Pacific/Kiritimati";
const DAY_MS = 86_400_000;

type SnapshotRow = ReturnType<typeof listFeedSnapshots>[number];

/** The minutes each game's snapshots tell of, on the day they were played. */
function trackPlay(snapshots: SnapshotRow[], timeZone: string) {
  const tracks = new Map<string, { snapshots: PlaySnapshot[]; row: SnapshotRow }>();
  for (const row of snapshots) {
    const key = `${row.connectionId}:${row.externalId}`;
    const track = tracks.get(key) ?? { snapshots: [], row };
    track.snapshots.push({
      date: row.date,
      minutes: row.minutes,
      takenAt: row.takenAt,
      lastPlayedAt: row.lastPlayedAt,
    });
    track.row = row;
    tracks.set(key, track);
  }
  // A snapshot from before starts were kept borrows the game's latest start, which can only
  // belong to the latest gap.
  for (const track of tracks.values()) {
    const last = track.snapshots.at(-1);
    if (last && !last.lastPlayedAt) last.lastPlayedAt = track.row.itemLastPlayedAt;
  }
  return [...tracks.values()].flatMap(({ snapshots: list, row }) =>
    dailyPlay(list, timeZone).map((play) => ({ row, ...play })),
  );
}

/** Moments wide enough for every zone's days of the range; the caller drops what falls outside. */
const momentsOf = (range: { from: string; to: string; gameId?: string | undefined }) => ({
  from: new Date(Date.parse(`${range.from}T00:00:00Z`) - DAY_MS),
  to: new Date(Date.parse(`${range.to}T00:00:00Z`) + 2 * DAY_MS),
  gameId: range.gameId,
});

/**
 * Names for the platforms a playthrough gets by default, for a game whose catalog entry happens
 * not to list them. The catalog's own names win when it does.
 */
const KNOWN_PLATFORMS: Record<string, string> = {
  win: "PC (Microsoft Windows)",
  ps5: "PlayStation 5",
  "ps4--1": "PlayStation 4",
  ps3: "PlayStation 3",
  psvita: "PlayStation Vita",
};

const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const platformName = (platforms: GamePlatform[], slug: string | null) =>
  slug === null
    ? null
    : (platforms.find((p) => p.slug === slug)?.name ?? KNOWN_PLATFORMS[slug] ?? slug);

type FoldStatus = Extract<FeedItem, { kind: "many" }>["status"];

/** Which status an event of a playthrough or a status amounts to, for folding a day's many. */
function foldStatusOf(item: FeedItem): FoldStatus | undefined {
  if (item.kind === "playthroughStart") return "playing";
  if (item.kind === "playthroughEnd") return item.result;
  if (item.kind === "status" && item.status !== "want" && item.status !== "unsorted") {
    return item.status;
  }
  return undefined;
}

/**
 * Hundreds of games marked at once would bury the rest of the day, so past a handful the
 * games of one status become one line, where the first of them stood.
 */
function foldMany(items: FeedItem[]): FeedItem[] {
  const groups = new Map<FoldStatus, FeedItem[]>();
  for (const item of items) {
    const status = foldStatusOf(item);
    if (status !== undefined) groups.set(status, [...(groups.get(status) ?? []), item]);
  }
  const folded = new Set(
    [...groups].filter(([, group]) => group.length > FEED_FOLD_OVER).map(([status]) => status),
  );
  if (folded.size === 0) return items;
  const out: FeedItem[] = [];
  const placed = new Set<FoldStatus>();
  for (const item of items) {
    const status = foldStatusOf(item);
    if (status === undefined || !folded.has(status)) {
      out.push(item);
      continue;
    }
    if (placed.has(status)) continue;
    placed.add(status);
    const games = new Map<string, Extract<FeedItem, { kind: "status" }>["game"]>();
    for (const member of groups.get(status) ?? []) {
      if ("game" in member) games.set(member.game.gameId, member.game);
    }
    out.push({ kind: "many", status, games: [...games.values()] });
  }
  return out;
}

export interface DiaryOptions {
  db: Db;
  imports: ImportRecords;
  now?: () => Date;
  serverTimeZone?: string;
}

type NoteInput = DiaryFields;
type PlaythroughInput = Pick<
  PlaythroughRow,
  "platform" | "startedOn" | "finishedOn" | "result" | "note"
>;

export function createDiary({
  db,
  imports,
  now = () => new Date(),
  serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: DiaryOptions) {
  const timeZoneOf = (userId: string) => getUserSetting(db, userId).timeZone ?? serverTimeZone;
  const today = (userId: string) => localDate(now(), timeZoneOf(userId));
  // A browser may be ahead of the zone the server knows, so a day is only refused as future
  // once it has begun nowhere on Earth.
  const isFuture = (date: string) => date > localDate(now(), EARLIEST_ZONE);

  function defaultPlatformOf(userId: string, gameId: string): string | null {
    const playtime = imports.gamePlaytime(userId, gameId);
    const sets = imports.gameTrophies(userId, gameId);
    const providers = new Set([
      ...(playtime?.bySource.map(({ provider }) => provider) ?? []),
      ...sets.map(({ provider }) => provider),
    ]);
    return defaultPlatform(
      [...providers].flatMap((provider): PlaySource[] => {
        if (provider === "steam") return [{ provider }];
        const platforms = sets.filter((s) => s.provider === "psn").map((s) => s.platform);
        return platforms.length === 0
          ? [{ provider }]
          : platforms.map((platform) => ({ provider, platform }));
      }),
    );
  }

  const platformsOf = (gameId: string) => findGame(db, gameId)?.platforms ?? [];

  function toNote(row: DiaryEntryRow, gameId: string): DiaryNote {
    return {
      id: row.id,
      gameId,
      date: row.date,
      minutes: row.minutes,
      platform: row.platform,
      text: row.text,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  function playthroughsOf(userId: string, entryId: string, gameId: string): Playthrough[] {
    const platforms = platformsOf(gameId);
    return orderPlaythroughs(listPlaythroughs(db, userId, entryId)).map((row, index) => ({
      id: row.id,
      number: index + 1,
      platform: row.platform,
      platformName: platformName(platforms, row.platform),
      startedOn: row.startedOn,
      finishedOn: row.finishedOn,
      result: row.result,
      note: row.note,
    }));
  }

  /** Days from `from` to `to` with hours, achievements or noted time of the game. */
  function playedDays(userId: string, gameId: string, from: string, to: string): string[] {
    const timeZone = timeZoneOf(userId);
    const range = { from, to, gameId };
    const days = new Set<string>();
    for (const { date } of trackPlay(listFeedSnapshots(db, userId, range), timeZone))
      days.add(date);
    for (const { earnedAt } of listFeedEarned(db, userId, momentsOf(range))) {
      if (earnedAt !== null) days.add(localDate(earnedAt, timeZone));
    }
    for (const { row } of listFeedNotes(db, userId, range)) {
      if ((row.minutes ?? 0) > 0) days.add(row.date);
    }
    return [...days].filter((date) => date >= from && date <= to);
  }

  /** The playthroughs follow the status: see `planPlaythroughStep` for the rules. */
  function followStatus(userId: string, entryId: string, gameId: string, status: LibraryStatus) {
    const day = today(userId);
    const timeZone = timeZoneOf(userId);
    const rows = listPlaythroughs(db, userId, entryId);
    const step = planPlaythroughStep(
      status,
      rows.map((row) => ({ ...row, createdOn: localDate(row.createdAt, timeZone) })),
      day,
    );
    switch (step.kind) {
      case "open":
        insertPlaythrough(
          db,
          entryId,
          {
            platform: defaultPlatformOf(userId, gameId),
            startedOn: playthroughStart(
              day,
              playedDays(userId, gameId, playWindowStart(day), day),
              rows,
            ),
            finishedOn: null,
            result: "playing",
            note: "",
            autoOn: day,
          },
          now(),
        );
        return;
      case "close":
        changePlaythrough(db, userId, step.id, {
          finishedOn: day,
          result: step.result,
          autoOn: day,
        });
        return;
      case "reopen":
        changePlaythrough(db, userId, step.id, { finishedOn: null, result: "playing" });
        return;
      case "delete":
        removePlaythrough(db, userId, step.id);
        return;
      case "record":
        insertActivity(db, { userId, entryId, kind: "status", date: day, value: status }, now());
        return;
      case "none":
        return;
    }
  }

  // —— The feed ——

  function collect(
    userId: string,
    range: { from: string; to: string; gameId?: string | undefined },
    language: AchievementLanguage,
  ): Map<string, { item: FeedItem; order: number }[]> {
    const timeZone = timeZoneOf(userId);
    const days = new Map<string, { item: FeedItem; order: number }[]>();
    const push = (date: string, item: FeedItem, order: number) => {
      if (date < range.from || date > range.to) return;
      const list = days.get(date) ?? [];
      list.push({ item, order });
      days.set(date, list);
    };
    const gameOf = (row: {
      gameId: string | null;
      name: string | null;
      coverImageId: string | null;
    }) =>
      row.gameId === null || row.name === null
        ? null
        : { gameId: row.gameId, name: row.name, coverUrl: imageUrl("covers", row.coverImageId) };
    // Events with no moment of their own sit on top of their day, above timed ones.
    const UNTIMED = Number.MAX_SAFE_INTEGER;

    const runs = listFeedPlaythroughs(db, userId, range);
    const numbers = new Map<string, number>();
    const byGame = new Map<string, PlaythroughRow[]>();
    for (const { row, gameId } of listGamesPlaythroughs(db, userId, [
      ...new Set(runs.map((r) => r.gameId)),
    ])) {
      byGame.set(gameId, [...(byGame.get(gameId) ?? []), row]);
    }
    for (const rows of byGame.values()) {
      orderPlaythroughs(rows).forEach((row, index) => numbers.set(row.id, index + 1));
    }
    for (const run of runs) {
      const game = gameOf(run);
      if (!game) continue;
      const { row } = run;
      const number = numbers.get(row.id) ?? 1;
      const name = platformName(run.platforms, row.platform);
      if (row.startedOn !== null) {
        push(
          row.startedOn,
          { kind: "playthroughStart", game, number, platformName: name },
          UNTIMED - 2,
        );
      }
      if (row.finishedOn !== null && row.result !== "playing") {
        push(
          row.finishedOn,
          {
            kind: "playthroughEnd",
            game,
            number,
            result: row.result,
            days: row.startedOn === null ? null : playthroughDays(row.startedOn, row.finishedOn),
            platformName: name,
          },
          UNTIMED - 1,
        );
      }
    }

    const notes = listFeedNotes(db, userId, range);
    const imported = imports.minutesByGame(userId, [...new Set(notes.map((n) => n.gameId))]);
    for (const note of notes) {
      const game = gameOf(note);
      if (!game) continue;
      const { row } = note;
      push(
        row.date,
        {
          kind: "note",
          game,
          id: row.id,
          minutes: row.minutes,
          platform: row.platform,
          platformName: platformName(note.platforms, row.platform),
          text: row.text,
          counted: (imported.get(note.gameId) ?? 0) === 0,
        },
        UNTIMED,
      );
    }

    for (const { row, ...rest } of listFeedActivity(db, userId, range)) {
      const order = row.at.getTime();
      if (row.kind === "imported") {
        if (row.provider !== null) {
          push(
            row.date,
            { kind: "imported", provider: row.provider, count: Number(row.value) },
            order,
          );
        }
        continue;
      }
      const game = gameOf(rest);
      if (!game) continue;
      if (row.kind === "rated")
        push(row.date, { kind: "rated", game, rating: Number(row.value) }, order);
      else push(row.date, { kind: row.kind, game, status: row.value as LibraryStatus }, order);
    }

    const played = new Map<string, { item: Extract<FeedItem, { kind: "played" }>; date: string }>();
    for (const { row, date, minutes } of trackPlay(
      listFeedSnapshots(db, userId, range),
      timeZone,
    )) {
      const game = gameOf(row);
      if (!game) continue;
      const key = `${date}:${row.gameId}:${row.provider}`;
      const seen = played.get(key);
      if (seen) seen.item.minutes += minutes;
      else
        played.set(key, {
          date,
          item: { kind: "played", game, provider: row.provider, minutes },
        });
    }
    for (const { date, item } of played.values()) push(date, item, UNTIMED - 3);

    const moments = momentsOf(range);
    const earned = listFeedEarned(db, userId, moments);
    const groups = new Map<
      string,
      { date: string; latest: number; item: Extract<FeedItem, { kind: "achievements" }> }
    >();
    const achievementOf = (row: (typeof earned)[number], earnedAt: Date) => ({
      id: row.achievementId,
      name: language === "ru" && row.nameRu ? row.nameRu : row.nameEn,
      detail: language === "ru" && row.detailRu ? row.detailRu : row.detailEn,
      iconUrl: row.iconKey === null ? null : `/api/connections/trophy-icon/${row.iconKey}`,
      type: row.type,
      earnedRate: row.earnedRate,
      earnedAt: earnedAt.toISOString(),
    });
    const platinums = new Map<string, Extract<FeedItem, { kind: "platinum" }>>();
    // Rows come newest first, so the first one seen of a set is its latest.
    const lastOfSet = new Map<
      string,
      {
        row: (typeof earned)[number];
        date: string;
        game: NonNullable<ReturnType<typeof gameOf>>;
        entry: ReturnType<typeof achievementOf>;
      }
    >();
    // Newest first; a platinum often comes in the same second as the trophy it completes the
    // set with, and it is the one that closed the set.
    const platinumFirst = (row: (typeof earned)[number]) => (row.type === "platinum" ? 1 : 0);
    for (const row of earned.sort(
      (a, b) =>
        (b.earnedAt?.getTime() ?? 0) - (a.earnedAt?.getTime() ?? 0) ||
        platinumFirst(b) - platinumFirst(a),
    )) {
      if (row.earnedAt === null) continue;
      const game = gameOf(row);
      if (!game) continue;
      const date = localDate(row.earnedAt, timeZone);
      const entry = achievementOf(row, row.earnedAt);
      const setKey = `${row.connectionId}:${row.setId}`;
      if (!lastOfSet.has(setKey)) lastOfSet.set(setKey, { row, date, game, entry });
      if (row.type === "platinum") {
        const item: Extract<FeedItem, { kind: "platinum" }> = {
          kind: "platinum",
          game,
          platform: row.setPlatform,
          item: entry,
          total: row.setTotal,
          // Settled below: only a platinum that came last closed its set that day.
          complete: false,
        };
        platinums.set(setKey, item);
        push(date, item, row.earnedAt.getTime());
        continue;
      }
      const key = `${date}:${row.gameId}:${row.provider}:${row.setPlatform}`;
      const group = groups.get(key);
      if (group) group.item.items.push(entry);
      else {
        groups.set(key, {
          date,
          latest: row.earnedAt.getTime(),
          item: {
            kind: "achievements",
            game,
            provider: row.provider,
            platform: row.setPlatform,
            items: [entry],
          },
        });
      }
    }
    for (const { date, latest, item } of groups.values()) push(date, item, latest);

    for (const set of listCompletedSets(db, userId, moments)) {
      const key = `${set.connectionId}:${set.setId}`;
      const last = lastOfSet.get(key);
      if (!last) continue;
      const platinum = platinums.get(key);
      if (last.row.type === "platinum" && platinum) platinum.complete = true;
      // A set with a platinum has that for its big day, even when add-ons close it later.
      if (set.platinum || last.row.type === "platinum") continue;
      push(
        last.date,
        {
          kind: "complete",
          game: last.game,
          provider: last.row.provider,
          platform: last.row.setPlatform,
          earned: last.row.setEarned,
          total: last.row.setTotal,
          last: last.entry,
          firstOn: localDate(set.first, timeZone),
        },
        (last.row.earnedAt?.getTime() ?? 0) + 1,
      );
    }

    return days;
  }

  /** The earliest day anything in the diary falls on, or none for an empty one. */
  function earliestDay(userId: string, gameId: string | undefined): string | null {
    const start = findFeedStart(db, userId, gameId);
    const firstEarned =
      start.earnedAt === null ? null : localDate(start.earnedAt, timeZoneOf(userId));
    return [start.day, firstEarned].reduce<string | null>(
      (low, day) => (day !== null && (low === null || day < low) ? day : low),
      null,
    );
  }

  function toDay(date: string, entries: { item: FeedItem; order: number }[]): FeedDay {
    const items = foldMany(entries.sort((a, b) => b.order - a.order).map(({ item }) => item));
    const minutes = items.reduce((total, item) => {
      if (item.kind === "played") return total + item.minutes;
      if (item.kind === "note" && item.counted) return total + (item.minutes ?? 0);
      return total;
    }, 0);
    return { date, minutes, items };
  }

  return {
    // —— Hooks of the collection ——

    /** A game came into the collection by hand. */
    onAdded(userId: string, gameId: string, status: LibraryStatus) {
      const entry = findEntryRef(db, userId, gameId);
      if (!entry) return;
      insertActivity(
        db,
        { userId, entryId: entry.id, kind: "added", date: today(userId), value: status },
        now(),
      );
      if (status === "playing") followStatus(userId, entry.id, gameId, status);
    },

    onStatusChanged(userId: string, gameId: string, status: LibraryStatus) {
      const entry = findEntryRef(db, userId, gameId);
      if (entry) followStatus(userId, entry.id, gameId, status);
    },

    onRated(userId: string, gameId: string, rating: number | null) {
      const entry = findEntryRef(db, userId, gameId);
      if (entry) replaceDayRating(db, userId, entry.id, today(userId), rating, now());
    },

    /** New games from an import, told one by one as matching finds them. */
    onImported(userId: string, provider: "steam" | "psn", added: number) {
      addImportedCount(db, userId, provider, today(userId), added, now());
    },

    noteMinutes: (userId: string, gameIds: string[]) => sumNoteMinutes(db, userId, gameIds),

    // —— What the person sees and edits ——

    feed(
      userId: string,
      {
        gameId,
        before,
        language,
      }: {
        gameId?: string | undefined;
        before?: string | undefined;
        language: AchievementLanguage;
      },
    ): { days: FeedDay[]; nextBefore: string | null } {
      const end = before === undefined ? today(userId) : shiftDay(before, -1);
      const earliest = earliestDay(userId, gameId);
      if (earliest === null || end < earliest) return { days: [], nextBefore: null };

      // Years can pass between two trophies, so the window widens until a page fills.
      let span = 31;
      let from: string;
      let found: Map<string, { item: FeedItem; order: number }[]>;
      for (;;) {
        const candidate = shiftDay(end, -(span - 1));
        from = candidate < earliest ? earliest : candidate;
        found = collect(userId, { from, to: end, gameId }, language);
        if (found.size >= FEED_PAGE_DAYS || from === earliest) break;
        span *= 4;
      }

      const dates = [...found.keys()].sort().reverse();
      const page = dates.slice(0, FEED_PAGE_DAYS);
      const last = page.at(-1);
      const more = dates.length > FEED_PAGE_DAYS || (last !== undefined && from > earliest);
      return {
        days: page.map((date) => toDay(date, found.get(date) ?? [])),
        nextBefore: more && last !== undefined ? last : null,
      };
    },

    range(
      userId: string,
      { from, to, language }: { from: string; to: string; language: AchievementLanguage },
    ): { days: FeedDay[]; start: string | null } {
      const found = collect(userId, { from, to }, language);
      return {
        days: [...found.keys()]
          .sort()
          .reverse()
          .map((date) => toDay(date, found.get(date) ?? [])),
        start: earliestDay(userId, undefined),
      };
    },

    strip(userId: string, { gameId }: { gameId?: string | undefined }) {
      const hoursSince = findFirstSnapshotDay(db, userId, gameId);
      let end = today(userId);
      if (gameId !== undefined) {
        // A game set aside long ago keeps its bars: its strip ends on its own last day.
        const [last] = this.feed(userId, { gameId, language: "en" }).days;
        if (last === undefined) return { days: [], hoursSince };
        end = last.date;
      }
      const from = shiftDay(end, -(STRIP_DAYS - 1));
      const found = collect(userId, { from, to: end, gameId }, "en");
      const days = Array.from({ length: STRIP_DAYS }, (_, index) => {
        const date = shiftDay(from, index);
        const entries = found.get(date);
        if (!entries) return { date, minutes: 0, game: null, events: false };
        const day = toDay(date, entries);
        const [lead] = groupDayByGame(day.items);
        const game = lead?.events[0] && "game" in lead.events[0] ? lead.events[0].game : null;
        return {
          date,
          minutes: day.minutes,
          game: game ? { gameId: game.gameId, coverUrl: game.coverUrl } : null,
          events: true,
        };
      });
      return { days, hoursSince };
    },

    /** Answers `undefined` for a game outside the collection. */
    options(userId: string, gameId: string) {
      if (!findEntryRef(db, userId, gameId)) return undefined;
      return { platforms: platformsOf(gameId), defaultPlatform: defaultPlatformOf(userId, gameId) };
    },

    addNote(userId: string, gameId: string, fields: NoteInput) {
      if (isFuture(fields.date)) return "date-in-future" as const;
      const entry = findEntryRef(db, userId, gameId);
      if (!entry) return "not-found" as const;
      return toNote(insertDiaryEntry(db, entry.id, fields, now()), gameId);
    },

    updateNote(userId: string, id: string, fields: NoteInput) {
      if (isFuture(fields.date)) return "date-in-future" as const;
      const found = findDiaryEntry(db, userId, id);
      if (!found) return "not-found" as const;
      const row = changeDiaryEntry(db, userId, id, fields, now());
      return row ? toNote(row, found.gameId) : ("not-found" as const);
    },

    removeNote(userId: string, id: string): boolean {
      if (!findDiaryEntry(db, userId, id)) return false;
      removeDiaryEntry(db, userId, id);
      return true;
    },

    /** Answers `undefined` for a game outside the collection. */
    playthroughs(userId: string, gameId: string): Playthrough[] | undefined {
      const entry = findEntryRef(db, userId, gameId);
      return entry ? playthroughsOf(userId, entry.id, gameId) : undefined;
    },

    addPlaythrough(userId: string, gameId: string, fields: PlaythroughInput) {
      if (hasFutureDay(fields)) return "date-in-future" as const;
      const entry = findEntryRef(db, userId, gameId);
      if (!entry) return "not-found" as const;
      const row = insertPlaythrough(db, entry.id, fields, now());
      return (
        playthroughsOf(userId, entry.id, gameId).find((p) => p.id === row.id) ??
        ("not-found" as const)
      );
    },

    updatePlaythrough(userId: string, id: string, fields: PlaythroughInput) {
      if (hasFutureDay(fields)) return "date-in-future" as const;
      const found = findPlaythrough(db, userId, id);
      if (!found) return "not-found" as const;
      // Edited by hand, it is no longer something a stray status click could take back.
      changePlaythrough(db, userId, id, { ...fields, autoOn: null });
      return (
        playthroughsOf(userId, found.row.entryId, found.gameId).find((p) => p.id === id) ??
        ("not-found" as const)
      );
    },

    removePlaythrough(userId: string, id: string): boolean {
      if (!findPlaythrough(db, userId, id)) return false;
      removePlaythrough(db, userId, id);
      return true;
    },
  };

  function hasFutureDay({
    startedOn,
    finishedOn,
  }: {
    startedOn: string | null;
    finishedOn: string | null;
  }) {
    return (
      (startedOn !== null && isFuture(startedOn)) || (finishedOn !== null && isFuture(finishedOn))
    );
  }
}

export type Diary = ReturnType<typeof createDiary>;
