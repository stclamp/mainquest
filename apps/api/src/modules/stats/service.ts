import { STATS_TOP_GAMES, STATS_YEAR_COVERS } from "@mainquest/contracts";
import type {
  LibraryStatus,
  StatsBlock,
  StatsOverview,
  StatsYear,
  StatsYearBlock,
} from "@mainquest/contracts";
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
  monthOf,
  pickHero,
  setHighlights,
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

type StatsGameRow = ReturnType<typeof listStatsGames>[number];

/** Hours by genre with whole percents, the rest last. */
function genreLines(games: readonly { minutes: number; genres: readonly string[] }[]) {
  const lines = splitGenres(games);
  const shares = wholeShares(lines.map(({ minutes }) => minutes));
  return lines.map((line, index) => ({ ...line, share: shares[index] ?? 0 }));
}

/** Hours by platform with names and whole percents; hours with no platform known come last. */
function platformLines(totals: ReadonlyMap<string | null, number>, games: readonly StatsGameRow[]) {
  const names = new Map<string, string>(Object.entries(KNOWN_PLATFORMS));
  for (const { platforms: list } of games) {
    for (const { slug, name } of list) names.set(slug, name);
  }
  const lines = [...totals]
    .filter(([, minutes]) => minutes > 0)
    .sort((a, b) => Number(a[0] === null) - Number(b[0] === null) || b[1] - a[1])
    .map(([platform, minutes]) => ({
      platform,
      name: platform === null ? null : (names.get(platform) ?? platform),
      minutes,
    }));
  const shares = wholeShares(lines.map(({ minutes }) => minutes));
  return lines.map((line, index) => ({ ...line, share: shares[index] ?? 0 }));
}

/** Collects the parts of a screen that failed, leaving the rest to be shown. */
function blocks<Name extends string>() {
  const failed: Name[] = [];
  function block<T>(name: Name, work: () => T): T | null {
    try {
      return work();
    } catch (error) {
      console.error(`Statistics block ${name} failed`, error);
      failed.push(name);
      return null;
    }
  }
  return { failed, block };
}

export function createStats({
  db,
  serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: StatsOptions) {
  const timeZoneOf = (userId: string) => getUserSetting(db, userId).timeZone ?? serverTimeZone;

  /** What both screens read, each part read once and only when asked for. */
  function readings(userId: string, timeZone: string) {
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
    const hoursSince = once(() => findHoursSince(db, userId));
    /** Play by the person's day that counts, from snapshots or notes, never both for a game. */
    const played = once(() => {
      const { trophyPlatforms } = imported();
      const tracked: DayPlay[] = listPlayChanges(db, userId).map((change) => ({
        gameId: change.gameId,
        date: changeDay(change, timeZone),
        minutes: change.minutes,
        platform: sourcePlatform(change.provider, trophyPlatforms.get(change.gameId) ?? []),
      }));
      return countedPlay(tracked, noted(), new Set(importedByGame().keys()));
    });
    const finished = once(() => listFinishedPlaythroughs(db, userId));
    const earned = once(() => listEarnedMoments(db, userId));
    return { games, imported, noted, importedByGame, hoursSince, played, finished, earned };
  }

  return {
    overview(userId: string): StatsOverview {
      const timeZone = timeZoneOf(userId);

      const { games, imported, noted, importedByGame, hoursSince, played, finished, earned } =
        readings(userId, timeZone);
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

      const { failed, block } = blocks<StatsBlock>();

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
        // The line under the table, on where hours come from, is part of this block.
        hoursSince();

        const byYear = new Map<
          number,
          { minutes: number; finished: boolean; completed: GameRow[]; platinums: number }
        >();
        type GameRow = ReturnType<typeof finished>[number];
        const yearRow = (year: number) => {
          const known = byYear.get(year);
          if (known) return known;
          const fresh = { minutes: 0, finished: false, completed: [] as GameRow[], platinums: 0 };
          byYear.set(year, fresh);
          return fresh;
        };
        for (const { date, minutes } of played()) yearRow(yearOf(date)).minutes += minutes;
        for (const run of finished()) {
          const row = yearRow(yearOf(run.finishedOn));
          row.finished = true;
          if (run.result === "completed") row.completed.push(run);
        }
        for (const { earnedAt, platinum } of earned()) {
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

      const genres = block("genres", () =>
        genreLines(hours().map(({ row, minutes }) => ({ minutes, genres: row.genres }))),
      );

      const platforms = block("platforms", () => {
        const { minutes: bySource, trophyPlatforms } = imported();
        const imports = importedByGame();
        const totals = new Map<string | null, number>();
        const add = (platform: string | null, minutes: number) => {
          totals.set(platform, (totals.get(platform) ?? 0) + minutes);
        };
        for (const { gameId, provider, minutes } of bySource) {
          add(sourcePlatform(provider, trophyPlatforms.get(gameId) ?? []), minutes);
        }
        // Notes count only for games the services report nothing for, as everywhere else.
        for (const { gameId, minutes, platform } of noted()) {
          if (!imports.has(gameId)) add(platform, minutes);
        }
        return platformLines(totals, games());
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

    year(userId: string, year: number): StatsYear {
      const timeZone = timeZoneOf(userId);
      const { games, noted, importedByGame, hoursSince, played, finished, earned } = readings(
        userId,
        timeZone,
      );
      const { failed, block } = blocks<StatsYearBlock>();
      const inYear = (date: string) => yearOf(date) === year;

      const gameRows = once(() => new Map(games().map((row) => [row.gameId, row])));
      const playedInYear = once(() => played().filter(({ date }) => inYear(date)));
      /** Each game's hours in the year, the most first. */
      const byGame = once(() => {
        const totals = new Map<string, number>();
        for (const { gameId, minutes } of playedInYear()) {
          totals.set(gameId, (totals.get(gameId) ?? 0) + minutes);
        }
        return [...totals]
          .flatMap(([gameId, minutes]) => {
            const row = gameRows().get(gameId);
            return row && minutes > 0 ? [{ row, minutes }] : [];
          })
          .sort((a, b) => b.minutes - a.minutes || a.row.name.localeCompare(b.row.name));
      });
      /** Playthroughs that ended in the year, in order. */
      const runs = once(() =>
        finished()
          .filter(({ finishedOn }) => inYear(finishedOn))
          .sort((a, b) => a.finishedOn.localeCompare(b.finishedOn) || a.name.localeCompare(b.name)),
      );
      const moments = once(() =>
        earned().map((row) => ({
          ...row,
          date: localDate(row.earnedAt, timeZone),
        })),
      );
      /** Platinums and whole sets of the year, in the order they came. */
      const highlights = once(() =>
        setHighlights(
          moments().map((row) => ({
            setKey: `${row.connectionId}:${row.setId}`,
            gameId: row.gameId,
            earnedAt: row.earnedAt,
            platinum: row.platinum,
            setHasPlatinum: row.setPlatinum,
            setComplete: row.setTotal > 0 && row.setEarned >= row.setTotal,
          })),
        ).flatMap((highlight) => {
          const date = localDate(highlight.at, timeZone);
          const row = gameRows().get(highlight.gameId);
          return row && inYear(date) ? [{ row, kind: highlight.kind, date }] : [];
        }),
      );

      const hero = block("hero", () => {
        const withPicture = (row: StatsGameRow) => ({
          row,
          backgroundUrl: imageUrl("backgrounds", row.backgroundImageId),
        });
        const latestFirst = <T>(list: readonly T[]) => [...list].reverse();
        const picked = pickHero(
          () => byGame().map(({ row }) => withPicture(row)),
          () =>
            latestFirst(runs().filter(({ result }) => result === "completed")).flatMap((run) => {
              const row = gameRows().get(run.gameId);
              return row ? [withPicture(row)] : [];
            }),
          () => latestFirst(highlights()).map(({ row }) => withPicture(row)),
        );
        if (picked === null) return null;
        const minutes = byGame().find(({ row }) => row.gameId === picked.row.gameId)?.minutes;
        return {
          game: gameOf(picked.row),
          backgroundUrl: picked.backgroundUrl,
          minutes: minutes ?? null,
        };
      });

      const totals = block("totals", () => ({
        minutes: byGame().reduce((sum, { minutes }) => sum + minutes, 0),
        games: byGame().length,
        completed: runs().filter(({ result }) => result === "completed").length,
        platinums: highlights().filter(({ kind }) => kind === "platinum").length,
        earned: moments().filter(({ date }) => inYear(date)).length,
      }));

      const months = block("months", () => {
        const list = Array.from({ length: 12 }, () => ({
          minutes: 0,
          byGame: new Map<string, number>(),
          runs: [] as NonNullable<StatsYear["months"]>[number]["runs"],
        }));
        for (const { gameId, date, minutes } of playedInYear()) {
          const month = list[monthOf(date)];
          if (!month) continue;
          month.minutes += minutes;
          month.byGame.set(gameId, (month.byGame.get(gameId) ?? 0) + minutes);
        }
        for (const run of runs()) {
          list[monthOf(run.finishedOn)]?.runs.push({
            game: gameOf(run),
            date: run.finishedOn,
            result: run.result === "completed" ? "completed" : "dropped",
          });
        }
        return list.map(({ minutes, byGame: played, runs: ended }) => {
          const [top] = [...played]
            .flatMap(([gameId, gameMinutes]) => {
              const row = gameRows().get(gameId);
              return row && gameMinutes > 0 ? [{ row, minutes: gameMinutes }] : [];
            })
            .sort((a, b) => b.minutes - a.minutes || a.row.name.localeCompare(b.row.name));
          return { minutes, game: top ? gameOf(top.row) : null, runs: ended };
        });
      });

      const topGames = block("topGames", () =>
        byGame().map(({ row, minutes }) => ({ game: gameOf(row), minutes })),
      );

      const genres = block("genres", () =>
        genreLines(byGame().map(({ row, minutes }) => ({ minutes, genres: row.genres }))),
      );

      const platforms = block("platforms", () => {
        const totals = new Map<string | null, number>();
        for (const { platform, minutes } of playedInYear()) {
          totals.set(platform, (totals.get(platform) ?? 0) + minutes);
        }
        return platformLines(totals, games());
      });

      const achievements = block("achievements", () => {
        let trophies = 0;
        let steam = 0;
        for (const { date, provider } of moments()) {
          if (!inYear(date)) continue;
          if (provider === "psn") trophies += 1;
          else steam += 1;
        }
        return {
          highlights: highlights().map(({ row, kind, date }) => ({
            game: gameOf(row),
            kind,
            date,
          })),
          trophies,
          steam,
        };
      });

      // The same years as the overview's table, so that the tabs agree on both screens.
      const years = block("years", () => {
        const found = new Set<number>();
        for (const { date, minutes } of played()) if (minutes > 0) found.add(yearOf(date));
        for (const { finishedOn } of finished()) found.add(yearOf(finishedOn));
        for (const { date } of moments()) found.add(yearOf(date));
        return [...found].sort((a, b) => b - a);
      });

      let since: ReturnType<typeof findHoursSince> = { day: null, providers: [] };
      let notedBefore = false;
      try {
        since = hoursSince();
        const { day } = since;
        notedBefore =
          day !== null &&
          noted().some(
            ({ gameId, date }) => date < day && inYear(date) && !importedByGame().has(gameId),
          );
      } catch {
        // Only the line under the months depends on it; without it, it names no services.
      }

      return {
        year,
        hero,
        totals,
        months,
        topGames,
        genres,
        platforms,
        achievements,
        years,
        hoursSince: { ...since, notedBefore },
        failed,
      };
    },
  };
}

export type Stats = ReturnType<typeof createStats>;
