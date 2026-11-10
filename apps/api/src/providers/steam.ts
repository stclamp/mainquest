import { checkKey, type Fetch, type KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";

const SUMMARIES_URL = "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/";
// The account Valve's own documentation uses as its example.
const PUBLIC_STEAM_ID = "76561197960435530";
const REJECTED = [401, 403];
// Valve allows 100,000 calls a day, a little over one a second.
const MIN_GAP_MS = 1000;

const pace = createPacer(MIN_GAP_MS);

export async function checkSteamKey(apiKey: string, fetch: Fetch): Promise<KeyCheck> {
  await pace();
  const url = new URL(SUMMARIES_URL);
  url.search = new URLSearchParams({ key: apiKey, steamids: PUBLIC_STEAM_ID }).toString();
  return checkKey((signal) => fetch(url, { signal }), REJECTED);
}

const RESOLVE_URL = "https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/";
const OWNED_GAMES_URL = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/";
const REQUEST_TIMEOUT_MS = 10_000;
// What ResolveVanityURL answers for a name nobody has taken.
const NO_MATCH = 42;

/** Carries a status and no response text, so that logging it can't leak a key. */
export class SteamError extends Error {
  constructor(public readonly reason: string) {
    super(`Steam request failed: ${reason}`);
  }
}

export interface SteamPlayer {
  name: string | null;
  avatarUrl: string | null;
}

export interface SteamOwnedGame {
  appId: string;
  name: string;
  minutes: number;
  lastPlayedAt: Date | null;
}

interface RawOwnedGame {
  appid: number;
  name?: string;
  playtime_forever?: number;
  rtime_last_played?: number;
}

export type Pace = (signal?: AbortSignal) => Promise<void>;

/** `wait` is shared by default, since Valve's limit counts every call this server makes. */
export function createSteamClient(fetch: Fetch, wait: Pace = pace) {
  async function get(address: string, parameters: Record<string, string>, signal?: AbortSignal) {
    await wait(signal);
    const url = new URL(address);
    url.search = new URLSearchParams(parameters).toString();
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      // Its text can quote the address, and with it the key.
      throw new SteamError(timeout.aborted ? "timeout" : "network");
    }
    if (!response.ok) throw new SteamError(String(response.status));
    try {
      return await response.json();
    } catch {
      throw new SteamError("invalid response");
    }
  }

  return {
    /** The account number behind a custom profile name, or undefined when nobody has the name. */
    async resolveVanity(apiKey: string, name: string, signal?: AbortSignal) {
      const body = (await get(RESOLVE_URL, { key: apiKey, vanityurl: name }, signal)) as {
        response?: { success?: number; steamid?: string };
      };
      const { success, steamid } = body.response ?? {};
      if (success === NO_MATCH) return undefined;
      if (success !== 1 || steamid === undefined) throw new SteamError("unexpected answer");
      return steamid;
    },

    /** Undefined when Steam has no such account. */
    async player(apiKey: string, steamId: string, signal?: AbortSignal) {
      const body = (await get(SUMMARIES_URL, { key: apiKey, steamids: steamId }, signal)) as {
        response?: { players?: { personaname?: string; avatarfull?: string }[] };
      };
      const [player] = body.response?.players ?? [];
      if (!player) return undefined;
      return { name: player.personaname ?? null, avatarUrl: player.avatarfull ?? null };
    },

    /**
     * Every game bought, at 0 minutes too, and the free ones that were started: that is all
     * Steam lists. Undefined when the profile hides its game details.
     */
    async ownedGames(apiKey: string, steamId: string, signal?: AbortSignal) {
      const body = (await get(
        OWNED_GAMES_URL,
        {
          key: apiKey,
          steamid: steamId,
          include_appinfo: "1",
          include_played_free_games: "1",
          format: "json",
        },
        signal,
      )) as { response?: { game_count?: number; games?: RawOwnedGame[] } };
      // A hidden profile gets an empty answer rather than an error.
      if (body.response?.game_count === undefined) return undefined;
      return (body.response.games ?? []).map((game): SteamOwnedGame => ({
        appId: String(game.appid),
        name: game.name ?? `App ${String(game.appid)}`,
        minutes: game.playtime_forever ?? 0,
        lastPlayedAt:
          game.rtime_last_played === undefined || game.rtime_last_played === 0
            ? null
            : new Date(game.rtime_last_played * 1000),
      }));
    },
  };
}

export type SteamClient = ReturnType<typeof createSteamClient>;
