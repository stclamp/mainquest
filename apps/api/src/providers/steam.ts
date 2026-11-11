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
const ACHIEVEMENTS_URL =
  "https://api.steampowered.com/IPlayerService/GetTopAchievementsForGames/v1/";
// Steam turns away an address holding 500 games as too long; 200 go through in under a second.
export const ACHIEVEMENT_PORTION = 200;
// Above the most any game has, so the list of earned ones is never cut short.
const MAX_ACHIEVEMENTS = "10000";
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

export interface SteamAchievementSummary {
  appId: string;
  earned: number;
  total: number;
}

interface RawAchievementGame {
  appid: number;
  total_achievements?: number;
  achievements?: unknown[];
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

    /**
     * How many achievements each game has and how many of them the person earned, for games
     * that have any. Many games go in one request, so a whole library costs a few of them.
     */
    async achievementSummaries(
      apiKey: string,
      steamId: string,
      appIds: string[],
      signal?: AbortSignal,
    ) {
      const summaries: SteamAchievementSummary[] = [];
      for (let start = 0; start < appIds.length; start += ACHIEVEMENT_PORTION) {
        const portion = appIds.slice(start, start + ACHIEVEMENT_PORTION);
        const body = (await get(
          ACHIEVEMENTS_URL,
          {
            key: apiKey,
            steamid: steamId,
            language: "english",
            max_achievements: MAX_ACHIEVEMENTS,
            ...Object.fromEntries(
              portion.map((appId, index) => [`appids[${String(index)}]`, appId]),
            ),
          },
          signal,
        )) as { response?: { games?: RawAchievementGame[] } };
        // Steam answers a hidden profile with an empty response. Taken for "no achievements", it
        // would wipe every summary the connection had.
        const games: unknown = body.response?.games;
        if (!Array.isArray(games)) throw new SteamError("no games in answer");
        for (const game of games as RawAchievementGame[]) {
          // A game without achievements comes back without a total, or with 0.
          const total = game.total_achievements ?? 0;
          if (total <= 0) continue;
          summaries.push({
            appId: String(game.appid),
            earned: Math.min(game.achievements?.length ?? 0, total),
            total,
          });
        }
      }
      return summaries;
    },
  };
}

export type SteamClient = ReturnType<typeof createSteamClient>;
