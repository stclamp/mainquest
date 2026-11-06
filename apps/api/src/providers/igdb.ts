import type { Picture } from "@mainquest/domain";
import { checkKey, type Fetch, type KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";

const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const GAMES_URL = "https://api.igdb.com/v4/games";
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

export function createIgdbClient(fetch: Fetch, timeoutMs = SEARCH_TIMEOUT_MS) {
  let tokenEntry: TokenEntry | undefined;

  async function fetchToken(keys: IgdbKeys, signal: AbortSignal) {
    await pace(signal);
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

  async function post(keys: IgdbKeys, token: string, query: string, signal: AbortSignal) {
    await pace(signal);
    return fetch(GAMES_URL, {
      method: "POST",
      headers: { "Client-ID": keys.clientId, Authorization: `Bearer ${token}` },
      body: query,
      signal,
    });
  }

  async function query(keys: IgdbKeys, text: string, signal: AbortSignal): Promise<IgdbGame[]> {
    const token = await currentToken(keys, signal);
    let response = await post(keys, token, text, signal);
    if (response.status === 401) {
      // Whichever query notices first drops the token, the other then shares the new one.
      const seen = tokenEntry;
      if ((await seen?.value)?.token === token && tokenEntry === seen) tokenEntry = undefined;
      response = await post(keys, await currentToken(keys, signal), text, signal);
    }
    if (!response.ok) throw new IgdbError(String(response.status));
    return ((await response.json()) as RawGame[]).flatMap((raw) => toGame(raw) ?? []);
  }

  return {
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
