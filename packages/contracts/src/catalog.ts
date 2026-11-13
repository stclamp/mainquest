import { oc } from "@orpc/contract";
import { z } from "zod";
import { achievementLanguageSchema } from "./connections.js";
import { libraryStatusSchema, ratingSchema } from "./library.js";

export const SEARCH_LIMIT_MAX = 30;

/** The image route serves files, so it sits outside oRPC and checks its input with these. */
export const imageKindSchema = z.enum(["covers", "backgrounds", "logos"]);
export const imageIdSchema = z.string().regex(/^[a-z0-9]+$/);
export type ImageKind = z.infer<typeof imageKindSchema>;

const gameSummary = z.object({
  id: z.string(),
  name: z.string(),
  releaseYear: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
});
export type GameSummary = z.infer<typeof gameSummary>;

/** Null for a game this person doesn't have yet. */
const searchGame = gameSummary.extend({
  entry: z.object({ status: libraryStatusSchema, rating: ratingSchema.nullable() }).nullable(),
});
export type SearchGame = z.infer<typeof searchGame>;

export const catalogSearchInput = z.object({
  q: z.string().trim().min(2).max(100),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIMIT_MAX).default(SEARCH_LIMIT_MAX),
});

export const catalogContract = {
  search: oc
    .route({ method: "GET", path: "/catalog/search" })
    .input(catalogSearchInput)
    .output(
      z.object({
        games: z.array(searchGame),
        state: z.enum(["ok", "unavailable", "unconfigured"]),
      }),
    ),
  game: oc
    .route({ method: "GET", path: "/catalog/game" })
    .input(z.object({ gameId: z.string(), language: achievementLanguageSchema }))
    .output(
      gameSummary.extend({
        genres: z.array(z.string()),
        platforms: z.array(z.object({ slug: z.string(), name: z.string() })),
        summary: z.string().nullable(),
        // Which language `summary` is in, which on a Russian page can still be English.
        summaryLanguage: achievementLanguageSchema,
        igdbUrl: z.string(),
        backgroundUrl: z.string().nullable(),
        logoUrl: z.string().nullable(),
        fetchedAt: z.iso.datetime(),
      }),
    )
    .errors({ GAME_NOT_FOUND: { status: 404 } }),
};
