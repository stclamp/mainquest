import { STATS_TOP_GAMES, STATS_YEAR_COVERS } from "@mainquest/contracts";
import type { LibraryStatus, StatsBlock, StatsOverview } from "@mainquest/contracts";
import {
  findHoursSince,
  getUserSetting,
  listEarnedMoments,
  listFinishedPlaythroughs,
  listImportedMinutes,
  listNotedMinutes,
  listPlayChanges,
  listStatsGames,
} from "@mainquest/db";
import type { Db } from "@mainquest/db";
import {
  changeDay,
  countedPlay,
  gameMinutes,
  localDate,
  sourcePlatform,
  splitGenres,
  wholeShares,
  yearOf,
} from "@mainquest/domain";
import type { DayPlay } from "@mainquest/domain";
import { imageUrl } from "../catalog/service.js";

/** The order of the collection's statuses, as its filters show them. */
const STATUS_ORDER: LibraryStatus[] = ["completed", "playing", "want", "dropped", "unsorted"];

/** Names of the platforms hours from a service go to, for a collection whose games lack them. */
const KNOWN_PLATFORMS: Record<string, string> = {
  win: "PC (Microsoft Windows)",
  ps5: "PlayStation 5",
  "ps4--1": "PlayStation 4",
  ps3: "PlayStation 3",
  psvita: "PlayStation Vita",
};

export interface StatsOptions {
  db: Db;
  serverTimeZone?: string;
}

/** Runs a reading once, remembering what it gave or how it failed. */
function once<T>(read: () => T): () => T {
  let result: { value: T } | { error: unknown } | undefined;
  return () => {
    if (result === undefined) {
      try {
        result = { value: read() };
      } catch (error) {
        result = { error };
      }
    }
    if ("error" in result) throw result.error;
    return result.value;
  };
}

const gameOf = (row: { gameId: string; name: string; coverImageId: string | null }) => ({
  gameId: row.gameId,
  name: row.name,
  coverUrl: imageUrl("covers", row.coverImageId),
});

export function createStats({
  db,
  serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: StatsOptions) {
  const timeZoneOf = (userId: string) => getUserSetting(db, userId).timeZone ?? serverTimeZone;

  return {
    overview(userId: string): StatsOverview {
      const timeZone = timeZoneOf(userId);

      const games = once(() => listStatsGames(db, userId));
      const imported = once(() => listImportedMinutes(db, userId));
      const noted = once(() => listNotedMinutes(db, userId));
      /** Minutes per game the services report, for the games they report any for. */
      const importedByGame = once(() => {
        const totals = new Map<string, number>();
        for (const { gameId, minutes } of imported().minutes) {
          totals.set(gameId, (totals.get(gameId) ?? 0) + minutes);
        }
        return new Map([...totals].filter(([, minutes]) => minutes > 0));
      });
      /** Each game's hours, as on its page. */
      const hours = once(() => {
        const notes = new Map<string, number>();
        for (const { gameId, minutes } of noted()) {
          notes.set(gameId, (notes.get(gameId) ?? 0) + minutes);
        }
        return games().map((row) => ({
          row,
          minutes: gameMinutes(importedByGame().get(row.gameId), notes.get(row.gameId)),
        }));
      });

      /** Where the hours of years come from: the line under the table is part of that block. */
      const hoursSince = once(() => findHoursSince(db, userId));

      const failed: StatsBlock[] = [];
      function block<T>(name: StatsBlock, work: () => T): T | null {
        try {
          return work();
        } catch (error) {
          console.error(`Statistics block ${name} failed`, error);
          failed.push(name);
          return null;
        }
      }

      const totals = block("totals", () => ({
        minutes: hours().reduce((sum, { minutes }) => sum + minutes, 0),
        games: games().length,
        completed: games().filter(({ status }) => status === "completed").length,
      }));

      const collection = block("collection", () => {
        const counts = new Map<LibraryStatus, number>();
        for (const { status } of games()) counts.set(status, (counts.get(status) ?? 0) + 1);
        return STATUS_ORDER.flatMap((status) => {
          const count = counts.get(status) ?? 0;
          return count > 0 ? [{ status, count }] : [];
        });
      });

      const years = block("years", () => {
        hoursSince();
        const { trophyPlatforms } = imported();
        const tracked: DayPlay[] = listPlayChanges(db, userId).map((change) => ({
          gameId: change.gameId,
          date: changeDay(change, timeZone),
          minutes: change.minutes,
          platform: sourcePlatform(change.provider, trophyPlatforms.get(change.gameId) ?? []),
        }));
        const played = countedPlay(tracked, noted(), new Set(importedByGame().keys()));

        const byYear = new Map<
          number,
          { minutes: number; finished: boolean; completed: GameRow[]; platinums: number }
        >();
        type GameRow = ReturnType<typeof listFinishedPlaythroughs>[number];
        const yearRow = (year: number) => {
          const known = byYear.get(year);
          if (known) return known;
          const fresh = { minutes: 0, finished: false, completed: [] as GameRow[], platinums: 0 };
          byYear.set(year, fresh);
          return fresh;
        };
        for (const { date, minutes } of played) yearRow(yearOf(date)).minutes += minutes;
        for (const run of listFinishedPlaythroughs(db, userId)) {
          const row = yearRow(yearOf(run.finishedOn));
          row.finished = true;
          if (run.result === "completed") row.completed.push(run);
        }
        for (const { earnedAt, platinum } of listEarnedMoments(db, userId)) {
          const row = yearRow(yearOf(localDate(earnedAt, timeZone)));
          if (platinum) row.platinums += 1;
        }

        return [...byYear]
          .sort((a, b) => b[0] - a[0])
          .map(([year, row]) => {
            const completed = row.completed.sort(
              (a, b) => a.finishedOn.localeCompare(b.finishedOn) || a.name.localeCompare(b.name),
            );
            return {
              year,
              minutes: row.minutes > 0 ? row.minutes : null,
              completed: completed.length,
              games: completed.slice(0, STATS_YEAR_COVERS).map(gameOf),
              platinums: row.platinums,
            };
          });
      });

      const topGames = block("topGames", () =>
        hours()
          .filter(({ minutes }) => minutes > 0)
          .sort((a, b) => b.minutes - a.minutes || a.row.name.localeCompare(b.row.name))
          .slice(0, STATS_TOP_GAMES)
          .map(({ row, minutes }) => ({ game: gameOf(row), minutes })),
      );

      const genres = block("genres", () => {
        const lines = splitGenres(
          hours().map(({ row, minutes }) => ({ minutes, genres: row.genres })),
        );
        const shares = wholeShares(lines.map(({ minutes }) => minutes));
        return lines.map((line, index) => ({ ...line, share: shares[index] ?? 0 }));
      });

      const platforms = block("platforms", () => {
        const { minutes: bySource, trophyPlatforms } = imported();
        const imports = importedByGame();
        const totals = new Map<string | null, number>();
        const add = (platform: string | null, minutes: number) => {
          if (minutes > 0) totals.set(platform, (totals.get(platform) ?? 0) + minutes);
        };
        for (const { gameId, provider, minutes } of bySource) {
          add(sourcePlatform(provider, trophyPlatforms.get(gameId) ?? []), minutes);
        }
        // Notes count only for games the services report nothing for, as everywhere else.
        for (const { gameId, minutes, platform } of noted()) {
          if (!imports.has(gameId)) add(platform, minutes);
        }
        const names = new Map<string, string>(Object.entries(KNOWN_PLATFORMS));
        for (const { platforms: list } of games()) {
          for (const { slug, name } of list) names.set(slug, name);
        }
        const lines = [...totals]
          .sort((a, b) => Number(a[0] === null) - Number(b[0] === null) || b[1] - a[1])
          .map(([platform, minutes]) => ({
            platform,
            name: platform === null ? null : (names.get(platform) ?? platform),
            minutes,
          }));
        const shares = wholeShares(lines.map(({ minutes }) => minutes));
        return lines.map((line, index) => ({ ...line, share: shares[index] ?? 0 }));
      });

      let since: ReturnType<typeof findHoursSince> = {
        day: null,
        providers: [],
      };
      let notedBefore = false;
      try {
        since = hoursSince();
        const { day } = since;
        notedBefore =
          day !== null &&
          noted().some(({ gameId, date }) => date < day && !importedByGame().has(gameId));
      } catch {
        // Only lines of explanation depend on it; the years, which show it, already failed with it.
      }

      return {
        totals,
        collection,
        years,
        topGames,
        genres,
        platforms,
        hoursSince: { ...since, notedBefore },
        failed,
      };
    },
  };
}

export type Stats = ReturnType<typeof createStats>;
