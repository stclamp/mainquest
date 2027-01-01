import type { Picture } from "@mainquest/domain";
import { checkKey, type Fetch, type KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const GAMES_URL = "https://api.igdb.com/v4/games";
const EXTERNAL_GAMES_URL = "https://api.igdb.com/v4/external_games";
// IGDB's numbers for the stores it links games to. For the PlayStation Store the link is
// Sony's concept ID, the same one PSN's list of played games gives.
// IGDB files Xbox games under two sources: the Microsoft Store and Xbox Game Pass. Both use the
// store's product ID.
export const EXTERNAL_SOURCES = { steam: [1], psn: [36], xbox: [11, 54], epic: [26] } as const;
export type ExternalSource = keyof typeof EXTERNAL_SOURCES;
// The most IGDB answers with at once.
/** The most rows IGDB returns for one query. */
export const MAX_LIMIT = 500;
// Background work has no one waiting on a screen, so it can wait out a slow answer.
const JOB_TIMEOUT_MS = 30_000;
// Enough to tell whether one title is shared by several games.
const TITLE_CANDIDATES = 10;
// Twitch answers 400 to an unknown client ID. 401 and 403 are refusals in any API.
const REJECTED = [400, 401, 403];
const REQUESTS_PER_SECOND = 4;
const SEARCH_TIMEOUT_MS = 3000;
// Enough to reach past obscure matches, while the response still arrives within the timeout.
const QUERY_LIMIT = 50;
// A token that dies between this check and IGDB reading it would cost a pointless retry.
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

const pace = createPacer(1000 / REQUESTS_PER_SECOND);

const FIELDS = [
  "name",
  "first_release_date",
  "summary",
  "url",
  "total_rating_count",
  "genres.slug",
  "platforms.slug",
  "platforms.name",
  "cover.image_id",
  "artworks.image_id",
  "artworks.animated",
  "artworks.width",
  "artworks.artwork_type",
  "artworks.alpha_channel",
  "screenshots.image_id",
  "screenshots.animated",
  "screenshots.width",
].join(",");

// DLC, bundles, mods, episodes, seasons, ports, forks, packs and updates stay out, and
// `version_parent` removes the editions of a game that has its own entry.
const SHOWN_GAMES =
  'game_type.type = ("Main Game","Expansion","Standalone Expansion","Remake","Remaster",' +
  '"Expanded Game") & version_parent = null';

export interface IgdbKeys {
  clientId: string;
  clientSecret: string;
}

export interface IgdbGame {
  igdbId: string;
  ratingCount: number;
  name: string;
  firstReleaseDate: Date | undefined;
  summary: string | undefined;
  url: string;
  genres: string[];
  platforms: { slug: string; name: string }[];
  coverImageId: string | undefined;
  artworks: Picture[];
  screenshots: Picture[];
}

/** Carries a status and no response text, so that logging it can't leak a key. */
export class IgdbError extends Error {
  constructor(public readonly reason: string) {
    super(`IGDB request failed: ${reason}`);
  }
}

interface RawPicture {
  image_id?: string;
  animated?: boolean;
  width?: number;
  artwork_type?: number;
  alpha_channel?: boolean;
}

interface RawGame {
  id: number;
  version_parent?: number;
  name?: string;
  first_release_date?: number;
  summary?: string;
  url?: string;
  total_rating_count?: number;
  genres?: { slug: string }[];
  platforms?: { slug?: string; name: string }[];
  cover?: RawPicture;
  artworks?: RawPicture[];
  screenshots?: RawPicture[];
}

function toPictures(raw: RawPicture[] = []): Picture[] {
  return raw.flatMap((picture) => {
    const { image_id: imageId, animated = false, width = 0 } = picture;
    if (imageId === undefined) return [];
    const { artwork_type: artworkType, alpha_channel: alpha } = picture;
    return [{ imageId, animated, width, artworkType, alpha }];
  });
}

/** Nothing guarantees these two, and one incomplete game shouldn't cost the whole answer. */
function toGame(raw: RawGame): IgdbGame | undefined {
  if (raw.name === undefined || raw.url === undefined) return undefined;
  return {
    igdbId: String(raw.id),
    ratingCount: raw.total_rating_count ?? 0,
    name: raw.name,
    firstReleaseDate:
      raw.first_release_date === undefined ? undefined : new Date(raw.first_release_date * 1000),
    summary: raw.summary,
    url: raw.url,
    genres: (raw.genres ?? []).map(({ slug }) => slug),
    platforms: (raw.platforms ?? []).flatMap(({ slug, name }) =>
      slug === undefined ? [] : [{ slug, name }],
    ),
    coverImageId: raw.cover?.image_id,
    artworks: toPictures(raw.artworks),
    screenshots: toPictures(raw.screenshots),
  };
}

/** Text typed by a person goes inside a quoted string of the query language. */
function quoted(text: string): string {
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

interface TokenEntry {
  keys: IgdbKeys;
  value: Promise<{ token: string; expiresAt: number }>;
}

/** IGDB signs in through Twitch, so getting a token proves both values. */
export async function checkIgdbKeys(
  { clientId, clientSecret }: IgdbKeys,
  fetch: Fetch,
): Promise<KeyCheck> {
  await pace();
  return checkKey((signal) => requestToken({ clientId, clientSecret }, fetch, signal), REJECTED);
}

function requestToken(
  { clientId, clientSecret }: IgdbKeys,
  fetch: Fetch,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(TOKEN_URL, {
    method: "POST",
    // In the body and not the address, where a secret could end up in a proxy's log.
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    }),
    signal,
  });
}

export function createIgdbClient(fetch: Fetch, timeoutMs = SEARCH_TIMEOUT_MS, wait: Pace = pace) {
  let tokenEntry: TokenEntry | undefined;

  async function fetchToken(keys: IgdbKeys, signal: AbortSignal) {
    await wait(signal);
    const response = await requestToken(keys, fetch, signal);
    if (!response.ok) throw new IgdbError(`token ${String(response.status)}`);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    return { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  }

  function requestSharedToken(keys: IgdbKeys, signal: AbortSignal): TokenEntry {
    const entry = { keys, value: fetchToken(keys, signal) };
    // A failed request must not stay behind as the answer to whoever asks next.
    entry.value.catch(() => {
      if (tokenEntry === entry) tokenEntry = undefined;
    });
    tokenEntry = entry;
    return entry;
  }

  /** The two queries of a search start together and have to share one token request. */
  async function currentToken(keys: IgdbKeys, signal: AbortSignal): Promise<string> {
    const changed =
      tokenEntry?.keys.clientId !== keys.clientId ||
      tokenEntry.keys.clientSecret !== keys.clientSecret;
    const entry =
      changed || tokenEntry === undefined ? requestSharedToken(keys, signal) : tokenEntry;
    const { token, expiresAt } = await entry.value;
    if (expiresAt - TOKEN_EXPIRY_MARGIN_MS > Date.now()) return token;
    if (tokenEntry === entry) tokenEntry = undefined;
    return currentToken(keys, signal);
  }

  async function post(
    keys: IgdbKeys,
    token: string,
    query: string,
    signal: AbortSignal,
    url = GAMES_URL,
  ) {
    await wait(signal);
    return fetch(url, {
      method: "POST",
      headers: { "Client-ID": keys.clientId, Authorization: `Bearer ${token}` },
      body: query,
      signal,
    });
  }

  async function request<T>(
    keys: IgdbKeys,
    text: string,
    signal: AbortSignal,
    url = GAMES_URL,
  ): Promise<T[]> {
    const token = await currentToken(keys, signal);
    let response = await post(keys, token, text, signal, url);
    if (response.status === 401) {
      // Whichever query notices first drops the token, the other then shares the new one.
      const seen = tokenEntry;
      if ((await seen?.value)?.token === token && tokenEntry === seen) tokenEntry = undefined;
      response = await post(keys, await currentToken(keys, signal), text, signal, url);
    }
    if (!response.ok) throw new IgdbError(String(response.status));
    return (await response.json()) as T[];
  }

  async function query(keys: IgdbKeys, text: string, signal: AbortSignal): Promise<IgdbGame[]> {
    return (await request<RawGame>(keys, text, signal)).flatMap((raw) => toGame(raw) ?? []);
  }

  /** Runs `work` with a deadline, and lets no error out that could quote a key. */
  async function guarded<T>(
    timeoutMs: number,
    outer: AbortSignal | undefined,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    try {
      return await work(signal);
    } catch (error) {
      if (error instanceof IgdbError) throw error;
      throw new IgdbError(signal.aborted ? "timeout" : "network");
    }
  }

  const idList = (ids: (string | number)[]) => ids.map(String).join(",");
  const sourcesOf = (source: ExternalSource) => idList([...EXTERNAL_SOURCES[source]]);

  return {
    /**
     * The IDs a store sells one game under, lowest first: editions get IDs of their own,
     * and the lowest is usually the first release.
     */
    async externalIdsOf(
      keys: IgdbKeys,
      source: ExternalSource,
      igdbId: string,
      outer?: AbortSignal,
    ): Promise<string[]> {
      // A number goes into the query as it is, so nothing else may.
      if (!/^\d+$/u.test(igdbId)) return [];
      return guarded(timeoutMs, outer, async (signal) => {
        const links = await request<{ uid?: string }>(
          keys,
          `fields uid; where game = ${igdbId} & ` +
            `external_game_source = (${sourcesOf(source)}); limit 50;`,
          signal,
          EXTERNAL_GAMES_URL,
        );
        return links
          .flatMap(({ uid }) => (uid !== undefined && /^\d+$/u.test(uid) ? [uid] : []))
          .sort((a, b) => Number(a) - Number(b));
      });
    },

    /**
     * The games IGDB links to these store IDs, by ID. An edition that IGDB files under
     * another game counts as that game, the way the search shows it.
     */
    async findByExternalIds(
      keys: IgdbKeys,
      source: ExternalSource,
      uids: string[],
      outer?: AbortSignal,
    ): Promise<Map<string, IgdbGame>> {
      if (uids.length === 0) return new Map<string, IgdbGame>();
      return guarded(JOB_TIMEOUT_MS, outer, async (signal) => {
        const links = await request<{ game?: number; uid?: string }>(
          keys,
          `fields game,uid; where external_game_source = (${sourcesOf(source)}) & ` +
            `uid = (${uids.map(quoted).join(",")}); limit ${String(MAX_LIMIT)};`,
          signal,
          EXTERNAL_GAMES_URL,
        );
        const gameIds = [...new Set(links.flatMap(({ game }) => game ?? []))];
        if (gameIds.length === 0) return new Map<string, IgdbGame>();

        const raw = await request<RawGame>(
          keys,
          `fields ${FIELDS},version_parent; where id = (${idList(gameIds)}); ` +
            `limit ${String(MAX_LIMIT)};`,
          signal,
        );
        const parentIds = [...new Set(raw.flatMap(({ version_parent: parent }) => parent ?? []))];
        const parents =
          parentIds.length === 0
            ? []
            : await request<RawGame>(
                keys,
                `fields ${FIELDS}; where id = (${idList(parentIds)}); limit ${String(MAX_LIMIT)};`,
                signal,
              );

        const byId = new Map<number, IgdbGame>();
        for (const game of [...raw, ...parents]) {
          const parsed = toGame(game);
          if (parsed) byId.set(game.id, parsed);
        }
        const shown = (game: RawGame) => byId.get(game.version_parent ?? game.id);
        const rawById = new Map(raw.map((game) => [game.id, game]));

        // An ID that leads to two different games, even after editions are folded into their
        // game, says nothing for sure: the title decides instead.
        const targets = new Map<string, Map<string, IgdbGame>>();
        for (const { game, uid } of links) {
          const linked = game === undefined ? undefined : rawById.get(game);
          const target = linked ? shown(linked) : undefined;
          if (uid === undefined || !target) continue;
          const games = targets.get(uid) ?? new Map<string, IgdbGame>();
          games.set(target.igdbId, target);
          targets.set(uid, games);
        }
        const found = new Map<string, IgdbGame>();
        for (const [uid, games] of targets) {
          const [only, ...others] = games.values();
          if (only && others.length === 0) found.set(uid, only);
        }
        return found;
      });
    },

    /** The games of these IGDB IDs, by ID. An ID IGDB no longer knows is left out. */
    async findByIds(
      keys: IgdbKeys,
      ids: string[],
      outer?: AbortSignal,
    ): Promise<Map<string, IgdbGame>> {
      // A number goes into the query as it is, so nothing else may.
      const numbers = ids.filter((id) => /^\d+$/u.test(id)).slice(0, MAX_LIMIT);
      if (numbers.length === 0) return new Map<string, IgdbGame>();
      return guarded(JOB_TIMEOUT_MS, outer, async (signal) => {
        const games = await query(
          keys,
          `fields ${FIELDS}; where id = (${idList(numbers)}); limit ${String(MAX_LIMIT)};`,
          signal,
        );
        return new Map(games.map((game) => [game.igdbId, game]));
      });
    },

    /** Games the search would show for `title`, a few at most, to look for the same name. */
    async findByTitle(keys: IgdbKeys, title: string, outer?: AbortSignal): Promise<IgdbGame[]> {
      return guarded(JOB_TIMEOUT_MS, outer, (signal) =>
        query(
          keys,
          `fields ${FIELDS}; search ${quoted(title)}; where ${SHOWN_GAMES}; ` +
            `limit ${String(TITLE_CANDIDATES)};`,
          signal,
        ),
      );
    },

    /** Sent as typed, whatever the language: IGDB matches other names of a game itself. */
    async search(keys: IgdbKeys, text: string) {
      const signal = AbortSignal.timeout(timeoutMs);
      const term = quoted(text);
      try {
        const [relevant, byName] = await Promise.all([
          query(
            keys,
            `fields ${FIELDS}; search ${term}; where ${SHOWN_GAMES}; limit ${String(QUERY_LIMIT)};`,
            signal,
          ),
          query(
            keys,
            `fields ${FIELDS}; where ${SHOWN_GAMES} & name ~ *${term}*; ` +
              `sort total_rating_count desc; limit ${String(QUERY_LIMIT)};`,
            signal,
          ),
        ]);
        return { relevant, byName };
      } catch (error) {
        if (error instanceof IgdbError) throw error;
        // Its text can quote the address and the request, so it stops here.
        throw new IgdbError(signal.aborted ? "timeout" : "network");
      }
    },
  };
}

export type IgdbClient = ReturnType<typeof createIgdbClient>;
