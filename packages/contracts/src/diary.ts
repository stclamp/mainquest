import { oc } from "@orpc/contract";
import { z } from "zod";
import { achievementLanguageSchema, connectionProviderSchema } from "./connections.js";
import { libraryStatusSchema, ratingSchema } from "./library.js";

export const DIARY_TEXT_MAX_LENGTH = 5000;
export const PLAYTHROUGH_NOTE_MAX_LENGTH = 2000;
/** A day has no more minutes than this, so neither does a note about one. */
export const DAY_MINUTES = 1440;
/** More games than this given one status on a day fold into a single line. */
export const FEED_FOLD_OVER = 5;
/** Days with something in them, per page of the feed. */
export const FEED_PAGE_DAYS = 20;
/** The longest stretch the calendar asks for at once: six weeks of a month's grid. */
export const RANGE_MAX_DAYS = 42;
/** Days in the strip above the feed: ten weeks. */
export const STRIP_DAYS = 70;

const day = z.iso.date();
const timestamp = z.iso.datetime();
const empty = z.object({});
const platformSlug = z.string().min(1).max(64);

export const playthroughResultSchema = z.enum(["playing", "completed", "dropped"]);
export type PlaythroughResult = z.infer<typeof playthroughResultSchema>;

const feedGame = z.object({
  gameId: z.string(),
  name: z.string(),
  coverUrl: z.string().nullable(),
});

const feedAchievement = z.object({
  id: z.string(),
  name: z.string(),
  /** Shown even for a hidden one: it is earned, so there is nothing left to spoil. */
  detail: z.string(),
  iconUrl: z.string().nullable(),
  /** Platinum, gold, silver or bronze on PlayStation; Steam has no kinds. */
  type: z.string().nullable(),
  earnedRate: z.number().nullable(),
  earnedAt: timestamp,
});

/** One line of the feed. Every kind but an import is about one game. */
export const feedItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("note"),
    game: feedGame,
    id: z.string(),
    minutes: z.number().int().positive().nullable(),
    platform: z.string().nullable(),
    platformName: z.string().nullable(),
    text: z.string(),
    /** Imported hours win over the person's own, so these minutes are not in the day's total. */
    counted: z.boolean(),
  }),
  z.object({
    kind: z.literal("playthroughStart"),
    game: feedGame,
    number: z.number().int().positive(),
    platformName: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("playthroughEnd"),
    game: feedGame,
    number: z.number().int().positive(),
    result: playthroughResultSchema.exclude(["playing"]),
    /** Empty when the start is not known. */
    days: z.number().int().positive().nullable(),
    platformName: z.string().nullable(),
  }),
  z.object({ kind: z.literal("added"), game: feedGame, status: libraryStatusSchema }),
  z.object({ kind: z.literal("rated"), game: feedGame, rating: ratingSchema }),
  z.object({ kind: z.literal("status"), game: feedGame, status: libraryStatusSchema }),
  /** Many games given one status on one day, as from choosing them in the grid: one line. */
  z.object({
    kind: z.literal("many"),
    status: libraryStatusSchema.extract(["playing", "completed", "dropped"]),
    games: z.array(feedGame).min(1),
  }),
  z.object({
    kind: z.literal("imported"),
    provider: connectionProviderSchema,
    count: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("played"),
    game: feedGame,
    provider: connectionProviderSchema,
    minutes: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("achievements"),
    game: feedGame,
    provider: connectionProviderSchema,
    platform: z.string(),
    items: z.array(feedAchievement).min(1),
  }),
  z.object({
    kind: z.literal("platinum"),
    game: feedGame,
    platform: z.string(),
    item: feedAchievement,
    /** Trophies in the set, and whether this platinum was the last of them to be earned. */
    total: z.number().int().nonnegative(),
    complete: z.boolean(),
  }),
  /** The last trophy or achievement of a set came in: the set is earned whole. */
  z.object({
    kind: z.literal("complete"),
    game: feedGame,
    provider: connectionProviderSchema,
    platform: z.string(),
    earned: z.number().int().positive(),
    total: z.number().int().positive(),
    last: feedAchievement,
    /** The day the first of the set was earned, for how long collecting it took. */
    firstOn: day,
  }),
]);
export type FeedItem = z.infer<typeof feedItemSchema>;

const feedDay = z.object({
  date: day,
  /** Minutes played that day, imported and the person's own counted once. */
  minutes: z.number().int().nonnegative(),
  items: z.array(feedItemSchema),
});
export type FeedDay = z.infer<typeof feedDay>;

export const diaryFeedInput = z.object({
  gameId: z.string().optional(),
  /** Days strictly before this one; the first page starts from today. */
  before: day.optional(),
  language: achievementLanguageSchema,
});

export const diaryRangeInput = z
  .object({ from: day, to: day, language: achievementLanguageSchema })
  .refine(
    ({ from, to }) =>
      from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 < RANGE_MAX_DAYS,
  );

const stripDay = z.object({
  date: day,
  minutes: z.number().int().nonnegative(),
  /** The game that led the day, whose cover colours its bar. */
  game: z.object({ gameId: z.string(), coverUrl: z.string().nullable() }).nullable(),
  /** Something happened that day, played or not. */
  events: z.boolean(),
});
export type StripDay = z.infer<typeof stripDay>;

const noteFields = z.object({
  date: day,
  minutes: z.number().int().min(1).max(DAY_MINUTES).nullable(),
  platform: platformSlug.nullable(),
  text: z.string().trim().max(DIARY_TEXT_MAX_LENGTH),
});

/** A note needs something in it: the time, the words, or both. */
const hasContent = ({ minutes, text }: { minutes: number | null; text: string }) =>
  minutes !== null || text.length > 0;

export const diaryAddInput = noteFields.extend({ gameId: z.string() }).refine(hasContent);
export const diaryUpdateInput = noteFields.extend({ id: z.string() }).refine(hasContent);

const note = noteFields.extend({ id: z.string(), gameId: z.string(), updatedAt: timestamp });
export type DiaryNote = z.infer<typeof note>;

const playthroughFields = z.object({
  platform: platformSlug.nullable(),
  startedOn: day.nullable(),
  finishedOn: day.nullable(),
  result: playthroughResultSchema,
  note: z.string().trim().max(PLAYTHROUGH_NOTE_MAX_LENGTH),
});

/** A running playthrough has no end, a finished one has one, and it is not before the start. */
const datesFit = ({ startedOn, finishedOn, result }: z.infer<typeof playthroughFields>) =>
  (result === "playing") === (finishedOn === null) &&
  (startedOn === null || finishedOn === null || startedOn <= finishedOn);

export const playthroughAddInput = playthroughFields
  .extend({ gameId: z.string() })
  .refine(datesFit);
export const playthroughUpdateInput = playthroughFields.extend({ id: z.string() }).refine(datesFit);

const playthrough = playthroughFields.extend({
  id: z.string(),
  number: z.number().int().positive(),
  platformName: z.string().nullable(),
});
export type Playthrough = z.infer<typeof playthrough>;

const platformChoice = z.object({ slug: z.string(), name: z.string() });

export const diaryContract = {
  feed: oc
    .route({ method: "GET", path: "/diary" })
    .input(diaryFeedInput)
    .output(z.object({ days: z.array(feedDay), nextBefore: day.nullable() })),
  /** Every day with something in it between two days, for a month of the calendar. */
  range: oc
    .route({ method: "GET", path: "/diary/range" })
    .input(diaryRangeInput)
    .output(
      z.object({
        days: z.array(feedDay),
        /** The first day anything happened, which the calendar goes no further back than. */
        start: day.nullable(),
      }),
    ),
  /** The last ten weeks, a bar a day: up to today, or up to a game's last day on its page. */
  strip: oc
    .route({ method: "GET", path: "/diary/strip" })
    .input(z.object({ gameId: z.string().optional() }))
    .output(
      z.object({
        days: z.array(stripDay),
        /** Hours by day are known from the first snapshot of a connection on; none without one. */
        hoursSince: day.nullable(),
      }),
    ),
  /** Platforms to choose from for a game, and the one a new note or playthrough starts with. */
  options: oc
    .route({ method: "GET", path: "/diary/options" })
    .input(z.object({ gameId: z.string() }))
    .output(
      z.object({ platforms: z.array(platformChoice), defaultPlatform: z.string().nullable() }),
    )
    .errors({ ENTRY_NOT_FOUND: { status: 404 } }),
  add: oc
    .route({ method: "POST", path: "/diary/add" })
    .input(diaryAddInput)
    .output(note)
    .errors({ ENTRY_NOT_FOUND: { status: 404 }, DATE_IN_FUTURE: { status: 400 } }),
  update: oc
    .route({ method: "POST", path: "/diary/update" })
    .input(diaryUpdateInput)
    .output(note)
    .errors({ NOT_FOUND: { status: 404 }, DATE_IN_FUTURE: { status: 400 } }),
  remove: oc
    .route({ method: "POST", path: "/diary/remove" })
    .input(z.object({ id: z.string() }))
    .output(empty)
    .errors({ NOT_FOUND: { status: 404 } }),
};

export const playthroughContract = {
  list: oc
    .route({ method: "GET", path: "/playthroughs" })
    .input(z.object({ gameId: z.string() }))
    .output(z.array(playthrough)),
  add: oc
    .route({ method: "POST", path: "/playthroughs/add" })
    .input(playthroughAddInput)
    .output(playthrough)
    .errors({ ENTRY_NOT_FOUND: { status: 404 }, DATE_IN_FUTURE: { status: 400 } }),
  update: oc
    .route({ method: "POST", path: "/playthroughs/update" })
    .input(playthroughUpdateInput)
    .output(playthrough)
    .errors({ NOT_FOUND: { status: 404 }, DATE_IN_FUTURE: { status: 400 } }),
  remove: oc
    .route({ method: "POST", path: "/playthroughs/remove" })
    .input(z.object({ id: z.string() }))
    .output(empty)
    .errors({ NOT_FOUND: { status: 404 } }),
};
