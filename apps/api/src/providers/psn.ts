import { durationMinutes } from "@mainquest/domain";
import type {
  AchievementLanguage,
  PsnPlayedTitle,
  PsnTrophySet,
  TrophyCounts,
} from "@mainquest/domain";
import { KEY_CHECK_TIMEOUT_MS } from "./key-check.js";
import type { Fetch, KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

// Sony has no API for anyone else, so the server signs in as the PlayStation mobile app. The
// client ID and the Basic value below identify that app, not an account: they are the same for
// everyone, ship inside the app, and every open-source PSN library carries them. They open
// nothing on their own; access comes from the admin's sign-in token, which is never in the code.
const AUTH_URL = "https://ca.account.sony.com/api/authz/v3/oauth";
const CLIENT_ID = "09515159-7237-4370-9b40-3806e67c0891";
// `CLIENT_ID:<the app's public client secret>`, base64-encoded.
const CLIENT_AUTH =
  "Basic MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=";
const REDIRECT_URI = "com.scee.psxandroid.scecompcall://redirect";
const SCOPE = "psn:mobile.v2.core psn:clientapp";

const PROFILE_URL = "https://us-prof.np.community.playstation.net/userProfile/v1/users";
const GAMES_URL = "https://m.np.playstation.com/api/gamelist/v2/users";
const TROPHIES_URL = "https://m.np.playstation.com/api/trophy/v1/users";
const SETS_URL = "https://m.np.playstation.com/api/trophy/v1/npCommunicationIds";

const REQUEST_TIMEOUT_MS = 10_000;
// Sony publishes no limit and bans accounts that ask too much: one call every two seconds,
// for the whole server, keeps a full import of a big library within minutes.
const MIN_GAP_MS = 2000;
const GAMES_PAGE = 200;
const TROPHIES_PAGE = 800;
// Sony refuses more titles than this in one question about their trophy sets.
export const TITLES_PER_SET_QUERY = 5;
// Renewed a little before Sony's hour runs out, so a request never goes with a stale token.
const TOKEN_MARGIN_MS = 60_000;

const pace = createPacer(MIN_GAP_MS);

/** Carries a reason and no response text, so that logging it can't leak a token. */
export class PsnError extends Error {
  constructor(public readonly reason: string) {
    super(`PlayStation request failed: ${reason}`);
  }
}

/** Sony no longer accepts the admin's NPSSO token. */
export class PsnTokenError extends Error {
  constructor() {
    super("PlayStation refused the sign-in token");
  }
}

/** The profile hides its games or its trophies from the server's account. */
export class PsnPrivateError extends Error {
  constructor() {
    super("The profile hides its games or trophies");
  }
}

export interface PsnProfile {
  accountId: string;
  onlineId: string;
  avatarUrl: string | null;
}

interface RawPlayedTitle {
  titleId?: string;
  name?: string;
  concept?: { id?: number | string };
  playDuration?: string;
  lastPlayedDateTime?: string;
}

interface RawTrophyTitle {
  npCommunicationId?: string;
  npServiceName?: string;
  trophySetVersion?: string;
  hasTrophyGroups?: boolean;
  lastUpdatedDateTime?: string;
  trophyTitleName?: string;
  trophyTitlePlatform?: string;
  progress?: number;
  earnedTrophies?: Partial<TrophyCounts>;
  definedTrophies?: Partial<TrophyCounts>;
}

const counts = (raw: Partial<TrophyCounts> = {}): TrophyCounts => ({
  bronze: raw.bronze ?? 0,
  silver: raw.silver ?? 0,
  gold: raw.gold ?? 0,
  platinum: raw.platinum ?? 0,
});

function toTrophySet(raw: RawTrophyTitle): PsnTrophySet | undefined {
  if (raw.npCommunicationId === undefined) return undefined;
  return {
    setId: raw.npCommunicationId,
    name: (raw.trophyTitleName ?? raw.npCommunicationId).trim(),
    platform: raw.trophyTitlePlatform ?? "",
    service: raw.npServiceName ?? "trophy",
    version: raw.trophySetVersion ?? "",
    hasGroups: raw.hasTrophyGroups ?? false,
    updatedAt: raw.lastUpdatedDateTime ?? null,
    progress: raw.progress ?? 0,
    earned: counts(raw.earnedTrophies),
    defined: counts(raw.definedTrophies),
  };
}

function toPlayedTitle(raw: RawPlayedTitle): PsnPlayedTitle | undefined {
  if (raw.titleId === undefined || raw.concept?.id === undefined) return undefined;
  const lastPlayed = raw.lastPlayedDateTime === undefined ? null : new Date(raw.lastPlayedDateTime);
  return {
    titleId: raw.titleId,
    conceptId: String(raw.concept.id),
    // Some names end in a line break.
    name: (raw.name ?? raw.titleId).trim(),
    minutes: raw.playDuration === undefined ? 0 : durationMinutes(raw.playDuration),
    lastPlayedAt: lastPlayed && !Number.isNaN(lastPlayed.getTime()) ? lastPlayed : null,
  };
}

export interface PsnSetRef {
  setId: string;
  service: string;
}

export interface PsnTrophyDefinition {
  trophyId: number;
  groupId: string;
  type: string;
  hidden: boolean;
  name: string;
  detail: string;
  iconUrl: string | null;
}

export interface PsnTrophyGroup {
  groupId: string;
  name: string;
}

export interface PsnEarnedTrophy {
  trophyId: number;
  earned: boolean;
  /** Sony may leave the date out, as for some trophies synced long ago. */
  earnedAt: Date | null;
  /** The share of all players who have it, in percent; Sony leaves it out for some old sets. */
  rate: number | null;
}

interface RawTrophy {
  trophyId?: number;
  trophyGroupId?: string;
  trophyType?: string;
  trophyHidden?: boolean;
  trophyName?: string;
  trophyDetail?: string;
  trophyIconUrl?: string;
}

interface RawEarnedTrophy {
  trophyId?: number;
  earned?: boolean;
  earnedDateTime?: string;
  trophyEarnedRate?: string;
}

const LOCALES: Record<AchievementLanguage, string> = { en: "en-US", ru: "ru-RU" };

// Sony keeps PS5 sets apart from older ones and wants to be told which kind is asked about.
const service = ({ service: name }: PsnSetRef) =>
  new URLSearchParams({ npServiceName: name }).toString();

function toDefinition(raw: RawTrophy): PsnTrophyDefinition | undefined {
  if (raw.trophyId === undefined) return undefined;
  return {
    trophyId: raw.trophyId,
    groupId: raw.trophyGroupId ?? "default",
    type: raw.trophyType ?? "bronze",
    hidden: raw.trophyHidden ?? false,
    name: (raw.trophyName ?? "").trim(),
    detail: (raw.trophyDetail ?? "").trim(),
    iconUrl: raw.trophyIconUrl ?? null,
  };
}

function toEarned(raw: RawEarnedTrophy): PsnEarnedTrophy | undefined {
  if (raw.trophyId === undefined) return undefined;
  const at = raw.earned && raw.earnedDateTime ? new Date(raw.earnedDateTime) : null;
  const rate = raw.trophyEarnedRate === undefined ? NaN : Number(raw.trophyEarnedRate);
  return {
    trophyId: raw.trophyId,
    earned: raw.earned ?? false,
    earnedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    rate: Number.isFinite(rate) ? rate : null,
  };
}

/** Sony sends the access code back in the address it redirects to, never in a body. */
function codeFrom(response: Response): string | undefined {
  const location = response.headers.get("location") ?? "";
  const query = location.startsWith(REDIRECT_URI) ? location.split("?")[1] : undefined;
  return query === undefined ? undefined : (new URLSearchParams(query).get("code") ?? undefined);
}

interface Tokens {
  accessToken: string;
  expiresAt: number;
}

/**
 * Talks to Sony as the admin's spare account. `wait` is shared by default: Sony's patience
 * counts every call the server makes, whoever's sync makes it.
 */
export function createPsnClient(
  fetch: Fetch,
  wait: Pace = pace,
  now: () => number = () => Date.now(),
  /** Told of every request about to go to Sony, sign-ins included, for the server's daily count. */
  onRequest: () => void = () => undefined,
) {
  // Kept in memory only: after a restart the server signs in again with the NPSSO token.
  let tokens: (Tokens & { npsso: string }) | undefined;

  async function send(url: string | URL, init: RequestInit, signal?: AbortSignal) {
    await wait(signal);
    onRequest();
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, {
        ...init,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      // Its text can quote the request, and with it a token.
      throw new PsnError(timeout.aborted ? "timeout" : "network");
    }
  }

  async function signIn(npsso: string, signal?: AbortSignal): Promise<Tokens> {
    const query = new URLSearchParams({
      access_type: "offline",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: SCOPE,
    });
    const authorized = await send(
      `${AUTH_URL}/authorize?${query.toString()}`,
      { headers: { Cookie: `npsso=${npsso}` }, redirect: "manual" },
      signal,
    );
    const code = codeFrom(authorized);
    if (code === undefined) {
      // A bad token is sent to the sign-in page with `login_required`; anything else is Sony's
      // trouble and worth another try, not a reason to stop every PlayStation sync.
      const location = authorized.headers.get("location") ?? "";
      if (authorized.status === 302 && location.includes("error=login_required")) {
        throw new PsnTokenError();
      }
      throw new PsnError(String(authorized.status));
    }

    const answer = await send(
      `${AUTH_URL}/token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: CLIENT_AUTH,
        },
        body: new URLSearchParams({
          code,
          redirect_uri: REDIRECT_URI,
          grant_type: "authorization_code",
          token_format: "jwt",
        }).toString(),
      },
      signal,
    );
    if (answer.status === 400 || answer.status === 401) throw new PsnTokenError();
    if (!answer.ok) throw new PsnError(String(answer.status));
    const body = (await answer.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (body.access_token === undefined) throw new PsnError("invalid response");
    return {
      accessToken: body.access_token,
      expiresAt: now() + (body.expires_in ?? 3600) * 1000 - TOKEN_MARGIN_MS,
    };
  }

  async function accessToken(npsso: string, signal?: AbortSignal): Promise<string> {
    if (tokens?.npsso === npsso && tokens.expiresAt > now()) return tokens.accessToken;
    const fresh = await signIn(npsso, signal);
    tokens = { ...fresh, npsso };
    return fresh.accessToken;
  }

  /** The answer's body, or the status Sony gave instead. */
  async function get(npsso: string, url: string, signal?: AbortSignal, language?: string) {
    const token = await accessToken(npsso, signal);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (language !== undefined) headers["Accept-Language"] = language;
    const response = await send(url, { headers }, signal);
    // The hour can end early, when the account signs in elsewhere.
    if (response.status === 401) {
      tokens = undefined;
      throw new PsnError("401");
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new PsnError(response.ok ? "invalid response" : String(response.status));
    }
    return { status: response.status, body };
  }

  return {
    /** Whether Sony takes the token, asked right away for the admin, within the usual 5 s. */
    async checkToken(npsso: string): Promise<KeyCheck> {
      const signal = AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS);
      try {
        // In the same queue as everything else: during an import it may run out of time, and the
        // token is then saved as not checked.
        const fresh = await signIn(npsso, signal);
        tokens = { ...fresh, npsso };
        return "valid";
      } catch (error) {
        if (error instanceof PsnTokenError) return "invalid";
        return "unreachable";
      }
    },

    /** Undefined when nobody has this Online ID. A hidden profile still answers here. */
    async profile(npsso: string, onlineId: string, signal?: AbortSignal) {
      const fields = "onlineId,accountId,avatarUrls";
      const { status, body } = await get(
        npsso,
        `${PROFILE_URL}/${encodeURIComponent(onlineId)}/profile2?fields=${fields}`,
        signal,
      );
      if (status === 404) return undefined;
      if (status !== 200) throw new PsnError(String(status));
      const profile = (
        body as {
          profile?: {
            accountId?: string;
            onlineId?: string;
            avatarUrls?: { size?: string; avatarUrl?: string }[];
          };
        }
      ).profile;
      if (profile?.accountId === undefined) throw new PsnError("unexpected answer");
      const avatars = profile.avatarUrls ?? [];
      const avatar = avatars.find(({ size }) => size === "l") ?? avatars[0];
      return {
        accountId: profile.accountId,
        onlineId: profile.onlineId ?? onlineId,
        avatarUrl: avatar?.avatarUrl ?? null,
      } satisfies PsnProfile;
    },

    /** PS4 and PS5 games with their hours, page by page. Throws `PsnPrivateError` when hidden. */
    async playedGames(npsso: string, accountId: string, signal?: AbortSignal) {
      const titles: PsnPlayedTitle[] = [];
      for (let offset = 0; ;) {
        const query = new URLSearchParams({
          categories: "ps4_game,ps5_native_game",
          limit: String(GAMES_PAGE),
          offset: String(offset),
        });
        const { status, body } = await get(
          npsso,
          `${GAMES_URL}/${accountId}/titles?${query.toString()}`,
          signal,
        );
        if (status === 403) throw new PsnPrivateError();
        if (status !== 200) throw new PsnError(String(status));
        const page = body as { titles?: RawPlayedTitle[]; nextOffset?: number | null };
        titles.push(...(page.titles ?? []).flatMap((raw) => toPlayedTitle(raw) ?? []));
        if (typeof page.nextOffset !== "number" || page.nextOffset <= offset) return titles;
        offset = page.nextOffset;
      }
    },

    /** Every set of trophies, PS3 and Vita ones too. Throws `PsnPrivateError` when hidden. */
    async trophySets(npsso: string, accountId: string, signal?: AbortSignal) {
      const sets: PsnTrophySet[] = [];
      for (let offset = 0; ; offset += TROPHIES_PAGE) {
        const query = new URLSearchParams({ limit: String(TROPHIES_PAGE), offset: String(offset) });
        const { status, body } = await get(
          npsso,
          `${TROPHIES_URL}/${accountId}/trophyTitles?${query.toString()}`,
          signal,
        );
        if (status === 403) throw new PsnPrivateError();
        if (status !== 200) throw new PsnError(String(status));
        const page = body as { trophyTitles?: RawTrophyTitle[]; totalItemCount?: number };
        const raw = page.trophyTitles ?? [];
        sets.push(...raw.flatMap((title) => toTrophySet(title) ?? []));
        if (raw.length === 0 || offset + TROPHIES_PAGE >= (page.totalItemCount ?? 0)) return sets;
      }
    },

    /**
     * The trophy sets of a few games, by title ID: Sony's own link between the two lists.
     * Up to `TITLES_PER_SET_QUERY` titles at a time.
     */
    async setsOfTitles(
      npsso: string,
      accountId: string,
      titleIds: string[],
      signal?: AbortSignal,
    ): Promise<Map<string, string[]>> {
      const query = new URLSearchParams({ npTitleIds: titleIds.join(",") });
      const { status, body } = await get(
        npsso,
        `${TROPHIES_URL}/${accountId}/titles/trophyTitles?${query.toString()}`,
        signal,
      );
      if (status === 403) throw new PsnPrivateError();
      // A title Sony doesn't know has no sets to give.
      if (status === 404) return new Map();
      if (status !== 200) throw new PsnError(String(status));
      const titles =
        (body as { titles?: { npTitleId?: string; trophyTitles?: RawTrophyTitle[] }[] }).titles ??
        [];
      return new Map(
        titles.flatMap(({ npTitleId, trophyTitles = [] }) =>
          npTitleId === undefined
            ? []
            : [[npTitleId, trophyTitles.flatMap(({ npCommunicationId: id }) => id ?? [])]],
        ),
      );
    },

    /** The trophies of a set as anyone sees them, in one language. The same for every player. */
    async trophyDefinitions(
      npsso: string,
      set: PsnSetRef,
      language: AchievementLanguage,
      signal?: AbortSignal,
    ): Promise<PsnTrophyDefinition[]> {
      const { status, body } = await get(
        npsso,
        `${SETS_URL}/${encodeURIComponent(set.setId)}/trophyGroups/all/trophies?${service(set)}`,
        signal,
        LOCALES[language],
      );
      if (status !== 200) throw new PsnError(String(status));
      const trophies = (body as { trophies?: RawTrophy[] }).trophies ?? [];
      return trophies.flatMap((raw) => toDefinition(raw) ?? []);
    },

    /** The names of a set's groups — the game itself and each expansion — in one language. */
    async trophyGroups(
      npsso: string,
      set: PsnSetRef,
      language: AchievementLanguage,
      signal?: AbortSignal,
    ): Promise<PsnTrophyGroup[]> {
      const { status, body } = await get(
        npsso,
        `${SETS_URL}/${encodeURIComponent(set.setId)}/trophyGroups?${service(set)}`,
        signal,
        LOCALES[language],
      );
      if (status !== 200) throw new PsnError(String(status));
      const groups =
        (body as { trophyGroups?: { trophyGroupId?: string; trophyGroupName?: string }[] })
          .trophyGroups ?? [];
      return groups.flatMap(({ trophyGroupId: groupId, trophyGroupName: name }) =>
        groupId === undefined ? [] : [{ groupId, name: (name ?? groupId).trim() }],
      );
    },

    /** Which trophies of a set the person has, with when, and how rare each one is. */
    async earnedTrophies(
      npsso: string,
      accountId: string,
      set: PsnSetRef,
      signal?: AbortSignal,
    ): Promise<PsnEarnedTrophy[]> {
      const { status, body } = await get(
        npsso,
        `${TROPHIES_URL}/${accountId}/npCommunicationIds/${encodeURIComponent(set.setId)}/trophyGroups/all/trophies?${service(set)}`,
        signal,
      );
      if (status === 403) throw new PsnPrivateError();
      if (status !== 200) throw new PsnError(String(status));
      const trophies = (body as { trophies?: RawEarnedTrophy[] }).trophies ?? [];
      return trophies.flatMap((raw) => toEarned(raw) ?? []);
    },
  };
}

export type PsnClient = ReturnType<typeof createPsnClient>;
