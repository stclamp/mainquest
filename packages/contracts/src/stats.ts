import { oc } from "@orpc/contract";
import { z } from "zod";
import { achievementLanguageSchema, connectionProviderSchema } from "./connections.js";
import { libraryStatusSchema } from "./library.js";

/** Games by hours on the overview. */
export const STATS_TOP_GAMES = 8;
/** Covers of completed games in a row of the table of years. */
export const STATS_YEAR_COVERS = 8;

const day = z.iso.date();
const minutes = z.number().int().nonnegative();

const statsGame = z.object({
  gameId: z.string(),
  name: z.string(),
  coverUrl: z.string().nullable(),
});

/** One part of the screen. Each is worked out on its own, so one that failed leaves the rest. */
export const statsBlockSchema = z.enum([
  "totals",
  "collection",
  "years",
  "topGames",
  "genres",
  "platforms",
]);
export type StatsBlock = z.infer<typeof statsBlockSchema>;

export const statsOverviewSchema = z.object({
  totals: z
    .object({
      minutes,
      /** Games in the collection. */
      games: z.number().int().nonnegative(),
      /** Games with the status "completed", as the collection's own filter counts them. */
      completed: z.number().int().nonnegative(),
    })
    .nullable(),
  collection: z
    .array(z.object({ status: libraryStatusSchema, count: z.number().int().positive() }))
    .nullable(),
  /** Every year with hours, an ended playthrough or an earned trophy, the latest first. */
  years: z
    .array(
      z.object({
        year: z.number().int(),
        /** Empty when the year has no hours known by day. */
        minutes: minutes.nullable(),
        completed: z.number().int().nonnegative(),
        /** The first completed games of the year, in the order they were finished. */
        games: z.array(statsGame),
        platinums: z.number().int().nonnegative(),
      }),
    )
    .nullable(),
  topGames: z.array(z.object({ game: statsGame, minutes })).nullable(),
  genres: z
    .array(
      z.object({
        /** A catalog genre; empty for the line that gathers the rest. */
        genre: z.string().nullable(),
        minutes,
        /** Whole percents, adding up to 100 over the list. */
        share: z.number().int().min(0).max(100),
      }),
    )
    .nullable(),
  platforms: z
    .array(
      z.object({
        /** A catalog platform; empty for hours with no platform known. */
        platform: z.string().nullable(),
        /** The catalog's name of the platform. */
        name: z.string().nullable(),
        minutes,
        share: z.number().int().min(0).max(100),
      }),
    )
    .nullable(),
  /** Where hours by day come from: services with snapshots, from the first day one tells of. */
  hoursSince: z.object({
    day: day.nullable(),
    providers: z.array(connectionProviderSchema),
    /** Whether hours from notes come before that day, so that earlier hours are the person's own. */
    notedBefore: z.boolean(),
  }),
  failed: z.array(statsBlockSchema),
});
export type StatsOverview = z.infer<typeof statsOverviewSchema>;

export const statsContract = {
  overview: oc
    .route({ method: "GET", path: "/stats" })
    .input(z.object({ language: achievementLanguageSchema }))
    .output(statsOverviewSchema),
};
