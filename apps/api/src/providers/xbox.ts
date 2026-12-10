import { createHash } from "node:crypto";
import { isXbox360Title, xboxUnlockTime } from "@mainquest/domain";
import type { AchievementLanguage, XboxTitle } from "@mainquest/domain";
import type { Fetch } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

// Microsoft has no API for anyone else, so the server signs in the way Minecraft launchers do.
// The client ID identifies that kind of app, not an account: it is public, ships inside those
// launchers, and opens nothing on its own. Access comes from the admin's sign-in, never in the code.
const CLIENT_ID = "00000000441cc96b";
const SCOPE = "service::user.auth.xboxlive.com::MBI_SSL";
const DEVICE_CODE_URL = "https://login.live.com/oauth20_connect.srf";
const TOKEN_URL = "https://login.live.com/oauth20_token.srf";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const USER_AUTH_URL = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize";
const PROFILE_URL = "https://profile.xboxlive.com/users";
const TITLES_URL = "https://titlehub.xboxlive.com/users";
const STATS_URL = "https://userstats.xboxlive.com/batch";
const ACHIEVEMENTS_URL = "https://achievements.xboxlive.com/users";

// The answer an account without an Xbox profile gets from XSTS.
const NO_PROFILE_ERROR = 2148916233;
// Without it the list of played titles stops at 1000.
const MAX_TITLES = 5000;
const MAX_ACHIEVEMENTS = 1000;
export const TITLES_PER_STATS_QUERY = 100;

const REQUEST_TIMEOUT_MS = 10_000;
// Microsoft publishes no limit: one call a second, for the whole server, stayed well clear of it.
const MIN_GAP_MS = 1000;
// Renewed a little before a token runs out, so a request never goes with a stale one.
const TOKEN_MARGIN_MS = 60_000;
const DEFAULT_TOKEN_LIFETIME_S = 3600;

const pace = createPacer(MIN_GAP_MS);

/** Carries a reason and no response text, so that logging it can't leak a token. */
export class XboxError extends Error {
  constructor(public readonly reason: string) {
    super(`Xbox request failed: ${reason}`);
  }
}

/**
 * Microsoft no longer takes the admin's sign-in: it was revoked, or the client ID itself was
 * turned off, which only a new version of the server can mend.
 */
export class XboxSignInError extends Error {
  constructor(
    public readonly kind: "revoked" | "client_disabled",
    /** The hash of the refresh token refused, so a newer sign-in isn't taken for refused. */
    public readonly fingerprint?: string,
  ) {
    super(
      kind === "revoked"
        ? "Microsoft refused the Xbox sign-in"
        : "Microsoft turned off this way of signing in",
    );
  }
}

/** The account signed in has no Xbox profile yet. */
export class XboxNoProfileError extends Error {
  constructor() {
    super("The account has no Xbox profile");
  }
}

/** Microsoft asked to slow down; `retryAfterMs` is its own wait, when it named one. */
export class XboxRateLimitError extends Error {
  constructor(public readonly retryAfterMs: number | undefined) {
    super("Xbox asked to slow down");
  }
}

export interface XboxDeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  /** Seconds to wait between questions about the code. */
  interval: number;
  expiresAt: Date;
}

export type XboxCodeAnswer =
  | { state: "pending" }
  | { state: "slow_down" }
  | { state: "expired" }
  | { state: "declined" }
  | { state: "signed_in"; refreshToken: string };

export interface XboxProfile {
  xuid: string;
  gamertag: string;
  gamerscore: number;
  avatarUrl: string | null;
}

export interface XboxAchievement {
  id: string;
  name: string;
  /** The description, or the hint shown before unlocking when there is no description. */
  detail: string;
  hidden: boolean;
  earned: boolean;
  earnedAt: Date | null;
  /** The share of players who have it, in percent. */
  rate: number | null;
  points: number | null;
  iconUrl: string | null;
}

/** Where the server keeps the sign-in that lasts: Microsoft replaces it on every renewal. */
export interface XboxSession {
  refreshToken(): string | undefined;
  /** Kept only while `replaced` is still the token in use: the admin may have signed in again. */
  saveRefreshToken(token: string, replaced: string): void;
}

export const tokenFingerprint = (token: string) => createHash("sha256").update(token).digest("hex");

interface RawTitle {
  titleId?: string;
  name?: string;
  type?: string;
  devices?: string[] | null;
  productId?: string | null;
  titleHistory?: { lastTimePlayed?: string } | null;
  achievement?: {
    currentAchievements?: number;
    currentGamerscore?: number;
    totalGamerscore?: number;
  } | null;
}

interface RawAchievement {
  id?: string;
  name?: string;
  progressState?: string;
  progression?: { timeUnlocked?: string };
  mediaAssets?: { type?: string; url?: string }[];
  isSecret?: boolean;
  description?: string;
  lockedDescription?: string;
  rewards?: { type?: string; value?: string }[];
  rarity?: { currentPercentage?: number };
}

interface Raw360Achievement {
  id?: number;
  name?: string;
  unlocked?: boolean;
  isSecret?: boolean;
  gamerscore?: number;
  imageId?: number;
  description?: string;
  lockedDescription?: string;
  timeUnlocked?: string;
  rarity?: { currentPercentage?: number };
}

const LOCALES: Record<AchievementLanguage, string> = { en: "en-US", ru: "ru-RU" };

const text = (value: string | undefined) => (value ?? "").trim();
const finite = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) ? value : null;

function toTitle(raw: RawTitle): XboxTitle | undefined {
  if (raw.titleId === undefined || raw.type !== "Game") return undefined;
  const achievement = raw.achievement ?? {};
  const lastPlayed = raw.titleHistory?.lastTimePlayed;
  const at = lastPlayed === undefined ? null : new Date(lastPlayed);
  return {
    titleId: raw.titleId,
    name: text(raw.name) || raw.titleId,
    devices: raw.devices ?? [],
    productId: raw.productId ?? null,
    lastPlayedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    achievements: {
      currentAchievements: achievement.currentAchievements ?? 0,
      currentGamerscore: achievement.currentGamerscore ?? 0,
      totalGamerscore: achievement.totalGamerscore ?? 0,
    },
  };
}

function toAchievement(raw: RawAchievement): XboxAchievement | undefined {
  if (raw.id === undefined) return undefined;
  const earned = raw.progressState === "Achieved";
  const points = raw.rewards?.find(({ type }) => type === "Gamerscore")?.value;
  return {
    id: raw.id,
    name: text(raw.name),
    // Shared by everyone with the game, so the same text whether this person unlocked it or not.
    detail: text(raw.description) || text(raw.lockedDescription),
    hidden: raw.isSecret ?? false,
    earned,
    earnedAt: earned ? xboxUnlockTime(raw.progression?.timeUnlocked) : null,
    rate: finite(raw.rarity?.currentPercentage),
    points: points === undefined ? null : finite(Number(points)),
    iconUrl: raw.mediaAssets?.find(({ type }) => type === "Icon")?.url ?? null,
  };
}

const hex = (value: number) => value.toString(16).toUpperCase();

/** Xbox 360 lists name an icon by number; its address is built from the game's and the icon's. */
export const xbox360IconUrl = (titleId: string, imageId: number) =>
  `https://image-ssl.xboxlive.com/global/t.${hex(Number(titleId))}/ach/0/${hex(imageId)}`;

function to360Achievement(titleId: string, raw: Raw360Achievement): XboxAchievement | undefined {
  if (raw.id === undefined) return undefined;
  const earned = raw.unlocked ?? false;
  return {
    id: String(raw.id),
    name: text(raw.name),
    detail: text(raw.description) || text(raw.lockedDescription),
    hidden: raw.isSecret ?? false,
    earned,
    earnedAt: earned ? xboxUnlockTime(raw.timeUnlocked) : null,
    rate: finite(raw.rarity?.currentPercentage),
    points: finite(raw.gamerscore),
    iconUrl: raw.imageId === undefined ? null : xbox360IconUrl(titleId, raw.imageId),
  };
}

/** Microsoft waits are in seconds, or a date. */
function retryAfterMs(response: Response, now: number): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

interface XboxAuth {
  header: string;
  expiresAt: number;
}

/**
 * Talks to Microsoft as the admin's spare account. `wait` is shared by default: Microsoft's
 * patience counts every call the server makes, whoever's sync makes it.
 */
export function createXboxClient(
  fetch: Fetch,
  session: XboxSession,
  wait: Pace = pace,
  now: () => number = () => Date.now(),
  /** Told of every request about to go to Microsoft, sign-ins included, for the daily count. */
  onRequest: () => void = () => undefined,
) {
  // Kept in memory only: after a restart the server signs in again with the refresh token.
  let access: { token: string; expiresAt: number } | undefined;
  let auth: XboxAuth | undefined;
  // Renewals go one at a time: each one replaces the refresh token the next would need.
  let renewing: Promise<XboxAuth> | undefined;

  async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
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
      throw new XboxError(timeout.aborted ? "timeout" : "network");
    }
  }

  async function json<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T;
    } catch {
      throw new XboxError(response.ok ? "invalid response" : String(response.status));
    }
  }

  const form = (fields: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

  /** Keeps the new refresh token before anything else: the old one may stop working. */
  function keep(
    body: { access_token?: string; refresh_token?: string; expires_in?: number },
    replaced: string,
  ) {
    if (body.access_token === undefined || body.refresh_token === undefined) {
      throw new XboxError("invalid response");
    }
    session.saveRefreshToken(body.refresh_token, replaced);
    access = {
      token: body.access_token,
      expiresAt: now() + (body.expires_in ?? DEFAULT_TOKEN_LIFETIME_S) * 1000 - TOKEN_MARGIN_MS,
    };
    auth = undefined;
  }

  async function refresh(signal?: AbortSignal): Promise<void> {
    const token = session.refreshToken();
    if (token === undefined) throw new XboxSignInError("revoked");
    const response = await send(
      TOKEN_URL,
      form({
        client_id: CLIENT_ID,
        grant_type: "refresh_token",
        refresh_token: token,
        scope: SCOPE,
      }),
      signal,
    );
    const body = await json<{
      error?: string;
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    }>(response);
    if (!response.ok) {
      if (body.error === "invalid_grant") {
        throw new XboxSignInError("revoked", tokenFingerprint(token));
      }
      if (body.error === "invalid_client" || body.error === "unauthorized_client") {
        throw new XboxSignInError("client_disabled", tokenFingerprint(token));
      }
      throw new XboxError(String(response.status));
    }
    keep(body, token);
  }

  /** Xbox Live, then XSTS, from a Microsoft access token. Throws `XboxNoProfileError`. */
  async function xboxLive(
    accessToken: string,
    signal?: AbortSignal,
  ): Promise<{ auth: XboxAuth; gamertag: string }> {
    const user = await send(
      USER_AUTH_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-xbl-contract-version": "1" },
        body: JSON.stringify({
          RelyingParty: "http://auth.xboxlive.com",
          TokenType: "JWT",
          // `t=` for a token of this kind of client; `d=` is for apps registered in Azure.
          Properties: {
            AuthMethod: "RPS",
            SiteName: "user.auth.xboxlive.com",
            RpsTicket: `t=${accessToken}`,
          },
        }),
      },
      signal,
    );
    if (!user.ok) throw new XboxError(`user ${String(user.status)}`);
    const userToken = (await json<{ Token?: string }>(user)).Token;
    if (userToken === undefined) throw new XboxError("invalid response");

    const xsts = await send(
      XSTS_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-xbl-contract-version": "1" },
        body: JSON.stringify({
          RelyingParty: "http://xboxlive.com",
          TokenType: "JWT",
          Properties: { SandboxId: "RETAIL", UserTokens: [userToken] },
        }),
      },
      signal,
    );
    const body = await json<{
      XErr?: number;
      Token?: string;
      NotAfter?: string;
      DisplayClaims?: { xui?: { uhs?: string; gtg?: string }[] };
    }>(xsts);
    if (xsts.status === 401 && body.XErr === NO_PROFILE_ERROR) throw new XboxNoProfileError();
    if (!xsts.ok) throw new XboxError(`xsts ${String(xsts.status)}`);
    const claims = body.DisplayClaims?.xui?.[0];
    if (body.Token === undefined || claims?.uhs === undefined) {
      throw new XboxError("invalid response");
    }
    const notAfter = body.NotAfter === undefined ? NaN : Date.parse(body.NotAfter);
    return {
      auth: {
        header: `XBL3.0 x=${claims.uhs};${body.Token}`,
        expiresAt:
          (Number.isNaN(notAfter) ? now() + DEFAULT_TOKEN_LIFETIME_S * 1000 : notAfter) -
          TOKEN_MARGIN_MS,
      },
      gamertag: claims.gtg ?? "",
    };
  }

  async function renew(signal?: AbortSignal): Promise<XboxAuth> {
    if (access === undefined || access.expiresAt <= now()) await refresh(signal);
    if (access === undefined) throw new XboxError("no access token");
    const fresh = (await xboxLive(access.token, signal)).auth;
    auth = fresh;
    return fresh;
  }

  async function authorization(signal?: AbortSignal): Promise<string> {
    if (auth !== undefined && auth.expiresAt > now()) return auth.header;
    renewing ??= renew(signal).finally(() => {
      renewing = undefined;
    });
    return (await renewing).header;
  }

  /** The answer's status and body, with the waits Microsoft asks for turned into errors. */
  async function call(
    url: string,
    contract: string,
    signal?: AbortSignal,
    init: { method?: string; body?: string; language?: string } = {},
  ): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = {
      Authorization: await authorization(signal),
      "x-xbl-contract-version": contract,
      "Accept-Language": init.language ?? LOCALES.en,
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await send(
      url,
      {
        method: init.method ?? "GET",
        headers,
        ...(init.body === undefined ? {} : { body: init.body }),
      },
      signal,
    );
    if (response.status === 429) throw new XboxRateLimitError(retryAfterMs(response, now()));
    // The tokens can end early; the next attempt signs in afresh.
    if (response.status === 401) {
      auth = undefined;
      throw new XboxError("401");
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { status: response.status, body };
  }

  /** Every page of a list of achievements, of whichever version the contract asks for. */
  async function achievementPages(
    url: (continuation: string | undefined) => string,
    contract: string,
    language: AchievementLanguage,
    signal?: AbortSignal,
  ): Promise<{ status: number; items: unknown[] }> {
    const items: unknown[] = [];
    let continuation: string | undefined;
    for (;;) {
      const { status, body } = await call(url(continuation), contract, signal, {
        language: LOCALES[language],
      });
      if (status !== 200) return { status, items };
      const page = body as {
        achievements?: unknown[];
        pagingInfo?: { continuationToken?: string | null };
      };
      items.push(...(page.achievements ?? []));
      const next = page.pagingInfo?.continuationToken ?? undefined;
      if (next === undefined || next === continuation) return { status, items };
      continuation = next;
    }
  }

  return {
    /** A code for the admin to type at microsoft.com/link. */
    async requestCode(signal?: AbortSignal): Promise<XboxDeviceCode> {
      const response = await send(
        DEVICE_CODE_URL,
        form({ client_id: CLIENT_ID, scope: SCOPE, response_type: "device_code" }),
        signal,
      );
      if (!response.ok) throw new XboxError(String(response.status));
      const body = await json<{
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        interval?: number;
        expires_in?: number;
      }>(response);
      if (body.device_code === undefined || body.user_code === undefined) {
        throw new XboxError("invalid response");
      }
      return {
        deviceCode: body.device_code,
        userCode: body.user_code,
        verificationUri: body.verification_uri ?? "https://www.microsoft.com/link",
        interval: body.interval ?? 5,
        expiresAt: new Date(now() + (body.expires_in ?? 900) * 1000),
      };
    },

    /** Whether the admin has signed in with the code yet. A sign-in keeps its refresh token. */
    async pollCode(deviceCode: string, signal?: AbortSignal): Promise<XboxCodeAnswer> {
      const response = await send(
        TOKEN_URL,
        form({ client_id: CLIENT_ID, grant_type: DEVICE_GRANT, device_code: deviceCode }),
        signal,
      );
      const body = await json<{
        error?: string;
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      }>(response);
      if (response.ok) {
        if (body.access_token === undefined || body.refresh_token === undefined) {
          throw new XboxError("invalid response");
        }
        access = {
          token: body.access_token,
          expiresAt: now() + (body.expires_in ?? DEFAULT_TOKEN_LIFETIME_S) * 1000 - TOKEN_MARGIN_MS,
        };
        auth = undefined;
        return { state: "signed_in", refreshToken: body.refresh_token };
      }
      switch (body.error) {
        case "authorization_pending":
          return { state: "pending" };
        case "slow_down":
          return { state: "slow_down" };
        case "expired_token":
          return { state: "expired" };
        case "authorization_declined":
        case "access_denied":
          return { state: "declined" };
        case "invalid_client":
        case "unauthorized_client":
          throw new XboxSignInError("client_disabled");
        default:
          throw new XboxError(String(response.status));
      }
    },

    /**
     * Goes through Xbox Live with the sign-in `pollCode` just brought, and names the account.
     * Throws `XboxNoProfileError` for an account that never made an Xbox profile.
     */
    async finishSignIn(signal?: AbortSignal): Promise<{ gamertag: string }> {
      if (access === undefined) throw new XboxError("no access token");
      const done = await xboxLive(access.token, signal);
      auth = done.auth;
      return { gamertag: done.gamertag };
    },

    /** Drops the tokens in memory, as after the admin signed in with another account. */
    forget(): void {
      access = undefined;
      auth = undefined;
    },

    /** Undefined when nobody has this gamertag. A private history still answers here. */
    async profile(gamertag: string, signal?: AbortSignal): Promise<XboxProfile | undefined> {
      const settings = "Gamertag,Gamerscore,GameDisplayPicRaw";
      const { status, body } = await call(
        `${PROFILE_URL}/gt(${encodeURIComponent(gamertag)})/profile/settings?settings=${settings}`,
        "2",
        signal,
      );
      if (status === 404) return undefined;
      if (status !== 200) throw new XboxError(String(status));
      const user = (
        body as {
          profileUsers?: { id?: string; settings?: { id?: string; value?: string }[] }[];
        }
      ).profileUsers?.[0];
      if (user?.id === undefined) throw new XboxError("unexpected answer");
      const setting = (id: string) => user.settings?.find((item) => item.id === id)?.value;
      const gamerscore = Number(setting("Gamerscore") ?? "0");
      return {
        xuid: user.id,
        gamertag: setting("Gamertag") ?? gamertag,
        gamerscore: Number.isFinite(gamerscore) ? gamerscore : 0,
        avatarUrl: setting("GameDisplayPicRaw") ?? null,
      };
    },

    /** Every game the person has played, the newest first. Empty for a private history. */
    async titles(xuid: string, signal?: AbortSignal): Promise<XboxTitle[]> {
      const { status, body } = await call(
        `${TITLES_URL}/xuid(${xuid})/titles/titlehistory/decoration/achievement,image,productid?maxItems=${String(MAX_TITLES)}`,
        "2",
        signal,
      );
      if (status !== 200) throw new XboxError(String(status));
      const titles = (body as { titles?: RawTitle[] }).titles ?? [];
      return titles.flatMap((raw) => toTitle(raw) ?? []);
    },

    /**
     * Minutes played, by title, for up to `TITLES_PER_STATS_QUERY` titles. A game Xbox keeps no
     * minutes for is left out.
     */
    async minutesPlayed(
      xuid: string,
      titleIds: string[],
      signal?: AbortSignal,
    ): Promise<Map<string, number>> {
      const { status, body } = await call(STATS_URL, "2", signal, {
        method: "POST",
        body: JSON.stringify({
          arrangebyfield: "xuid",
          xuids: [xuid],
          stats: titleIds.map((titleId) => ({ name: "MinutesPlayed", titleid: titleId })),
        }),
      });
      if (status !== 200) throw new XboxError(String(status));
      const minutes = new Map<string, number>();
      const lists =
        (
          body as {
            statlistscollection?: {
              stats?: { titleid?: string; name?: string; value?: string }[];
            }[];
          }
        ).statlistscollection ?? [];
      for (const { stats = [] } of lists) {
        for (const { titleid, name, value } of stats) {
          if (titleid === undefined || name !== "MinutesPlayed") continue;
          if (value === undefined || value === "") continue;
          const number = Number(value);
          if (Number.isFinite(number) && number >= 0) minutes.set(titleid, Math.floor(number));
        }
      }
      return minutes;
    },

    /**
     * A game's achievements as this person has them, in one language. Xbox 360 games answer in
     * an older format. Undefined when Microsoft won't show the list, as for a private history.
     */
    async achievements(
      xuid: string,
      title: Pick<XboxTitle, "titleId" | "devices">,
      language: AchievementLanguage,
      signal?: AbortSignal,
    ): Promise<XboxAchievement[] | undefined> {
      const base = (path: string, continuation: string | undefined) => {
        const query = new URLSearchParams({
          titleId: title.titleId,
          maxItems: String(MAX_ACHIEVEMENTS),
        });
        if (continuation !== undefined) query.set("continuationToken", continuation);
        return `${ACHIEVEMENTS_URL}/xuid(${xuid})/${path}?${query.toString()}`;
      };
      if (isXbox360Title(title)) {
        const { status, items } = await achievementPages(
          (next) => base("titleachievements", next),
          "3",
          language,
          signal,
        );
        if (status === 403 || status === 404) return undefined;
        if (status !== 200) throw new XboxError(String(status));
        return (items as Raw360Achievement[]).flatMap(
          (raw) => to360Achievement(title.titleId, raw) ?? [],
        );
      }
      const { status, items } = await achievementPages(
        (next) => base("achievements", next),
        "4",
        language,
        signal,
      );
      if (status === 403 || status === 404) return undefined;
      if (status !== 200) throw new XboxError(String(status));
      return (items as RawAchievement[]).flatMap((raw) => toAchievement(raw) ?? []);
    },
  };
}

export type XboxClient = ReturnType<typeof createXboxClient>;
