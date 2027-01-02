import { oc } from "@orpc/contract";
import { z } from "zod";
import { connectionProviderSchema } from "./connections.js";

export const LIBRARY_PAGE_SIZE = 100;
export const NOTE_MAX_LENGTH = 10_000;
/** A cursor can hold a whole game title, and titles have no length limit of their own. */
const CURSOR_MAX_LENGTH = 4096;

export const libraryStatusSchema = z.enum(["unsorted", "playing", "completed", "want", "dropped"]);
export type LibraryStatus = z.infer<typeof libraryStatusSchema>;

export const librarySortSchema = z.enum(["recent", "name", "rating", "playtime", "year", "added"]);
export type LibrarySort = z.infer<typeof librarySortSchema>;

/** Half-star steps, stored as a whole number so that no rounding can creep in. */
export const ratingSchema = z.number().int().min(1).max(10);
const timestamp = z.iso.datetime();
const empty = z.object({});
const gameTarget = z.object({ gameId: z.string() });

const entry = z.object({
  gameId: z.string(),
  status: libraryStatusSchema,
  rating: ratingSchema.nullable(),
  note: z.string(),
  addedAt: timestamp,
  updatedAt: timestamp,
  /**
   * Set for a game that came from an import, at 0 minutes too, and for one with minutes in the
   * person's own notes.
   */
  playtime: z
    .object({
      minutes: z.number().int().nonnegative(),
      since: z.iso.date().nullable(),
      /** Each service's share, for a game played on more than one. */
      bySource: z.array(
        z.object({
          provider: connectionProviderSchema,
          minutes: z.number().int().nonnegative(),
        }),
      ),
      /**
       * No hours came from an import, so these are the sum of the person's own notes. A game
       * imported at zero minutes keeps its services in `bySource`.
       */
      fromDiary: z.boolean(),
    })
    .nullable(),
  /**
   * One per set: a collection has a set for each game in it. PlayStation calls them trophies,
   * Steam achievements. Empty without either.
   */
  trophies: z.array(
    z.object({
      provider: connectionProviderSchema,
      setId: z.string(),
      name: z.string(),
      platform: z.string(),
      earned: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      progress: z.number().int().min(0).max(100),
      platinum: z.boolean(),
    }),
  ),
});
export type LibraryEntry = z.infer<typeof entry>;

const listItem = z.object({
  gameId: z.string(),
  name: z.string(),
  releaseYear: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
  status: libraryStatusSchema,
  rating: ratingSchema.nullable(),
  /** Imported play time; empty when nothing was imported or it was never played. */
  minutes: z.number().int().positive().nullable(),
  /** Came from an import, which brings it back unless removing it is remembered. */
  imported: z.boolean(),
  /** Where it was imported from, always in the same order. Empty for a game added by hand. */
  services: z.array(connectionProviderSchema),
});
export type LibraryItem = z.infer<typeof listItem>;

export const libraryListInput = z.object({
  status: libraryStatusSchema.optional(),
  sort: librarySortSchema.default("recent"),
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z.string().max(CURSOR_MAX_LENGTH).optional(),
  limit: z.coerce.number().int().min(1).max(LIBRARY_PAGE_SIZE).default(LIBRARY_PAGE_SIZE),
});

export const librarySetInput = gameTarget
  .extend({
    // "Unsorted" is what an import leaves behind, nobody can choose it.
    status: libraryStatusSchema.exclude(["unsorted"]).optional(),
    rating: ratingSchema.nullable().optional(),
  })
  .refine(({ status, rating }) => status !== undefined || rating !== undefined);

export const librarySetNoteInput = gameTarget.extend({
  note: z.string().max(NOTE_MAX_LENGTH),
});

/** Games per bulk request: more go out in several, one after another. */
export const BULK_MAX = 1000;

const EXCEPT_MAX = 10_000;

/** Chosen one by one, or every game under a filter apart from those taken back out. */
export const librarySelectionSchema = z.union([
  z.object({ ids: z.array(z.string()).min(1).max(BULK_MAX) }),
  z.object({
    filter: z.object({ status: libraryStatusSchema.optional() }),
    // Unmarking is one press per game, so this can grow past a request's thousand: the
    // database still takes far more in one query.
    except: z.array(z.string()).max(EXCEPT_MAX).default([]),
  }),
]);
export type LibrarySelection = z.input<typeof librarySelectionSchema>;

export const libraryBulkStatusInput = z.object({
  selection: librarySelectionSchema,
  status: libraryStatusSchema.exclude(["unsorted"]),
});

export const libraryViewSchema = z.enum(["grid6", "grid5", "list"]);
export type LibraryView = z.infer<typeof libraryViewSchema>;

/** How the diary opens: days one after another, or a month at a glance. */
export const diaryViewSchema = z.enum(["feed", "calendar"]);
export type DiaryView = z.infer<typeof diaryViewSchema>;

const viewSettings = z.object({
  view: libraryViewSchema,
  showNames: z.boolean(),
  diaryView: diaryViewSchema,
});
export type ViewSettings = z.infer<typeof viewSettings>;

export const libraryContract = {
  list: oc
    .route({ method: "GET", path: "/library" })
    .input(libraryListInput)
    .output(z.object({ items: z.array(listItem), nextCursor: z.string().nullable() }))
    .errors({ INVALID_CURSOR: { status: 400 } }),
  counts: oc.route({ method: "GET", path: "/library/counts" }).output(
    z.object({
      all: z.number().int().nonnegative(),
      unsorted: z.number().int().nonnegative(),
      playing: z.number().int().nonnegative(),
      completed: z.number().int().nonnegative(),
      want: z.number().int().nonnegative(),
      dropped: z.number().int().nonnegative(),
    }),
  ),
  entry: oc
    .route({ method: "GET", path: "/library/entry" })
    .input(gameTarget)
    .output(entry.nullable()),
  spotlight: oc.route({ method: "GET", path: "/library/spotlight" }).output(
    z
      .object({
        gameId: z.string(),
        name: z.string(),
        backgroundUrl: z.string(),
        logoUrl: z.string().nullable(),
      })
      .nullable(),
  ),
  view: oc.route({ method: "GET", path: "/library/view" }).output(viewSettings),
  setView: oc
    .route({ method: "POST", path: "/library/view" })
    .input(viewSettings.partial())
    .output(viewSettings),
  set: oc
    .route({ method: "POST", path: "/library/set" })
    .input(librarySetInput)
    .output(entry)
    .errors({ GAME_NOT_FOUND: { status: 404 }, NOTHING_TO_CHANGE: { status: 400 } }),
  setNote: oc
    .route({ method: "POST", path: "/library/note" })
    .input(librarySetNoteInput)
    .output(z.object({ updatedAt: timestamp }))
    .errors({ ENTRY_NOT_FOUND: { status: 404 } }),
  remove: oc
    .route({ method: "POST", path: "/library/remove" })
    .input(gameTarget)
    .output(empty)
    .errors({ ENTRY_NOT_FOUND: { status: 404 } }),
  bulkSetStatus: oc
    .route({ method: "POST", path: "/library/bulk/status" })
    .input(libraryBulkStatusInput)
    .output(z.object({ changed: z.number().int().nonnegative() })),
  bulkRemove: oc
    .route({ method: "POST", path: "/library/bulk/remove" })
    .input(z.object({ selection: librarySelectionSchema }))
    .output(z.object({ removed: z.number().int().nonnegative() })),
};
