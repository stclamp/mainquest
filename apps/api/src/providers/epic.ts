import { chunk } from "@mainquest/domain";
import type { EpicCatalogItem } from "@mainquest/domain";
import type { Fetch } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

// Epic has no API for a person's library, so the server signs in the way other open-source
// launchers do. These name Epic's own launcher, not an account: they are public, ship inside those
// launchers, and open nothing on their own. Access comes from each person's sign-in.
const CLIENT_ID = "34a02cf8f4414e29b15921876da36f9a";
const CLIENT_SECRET = "daafbccc737745039dffe53d94fc76cf";
const TOKEN_URL = "https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token";
const LIBRARY_URL = "https://library-service.live.use1a.on.epicgames.com/library/api/public";
const CATALOG_URL =
  "https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace";
const ACHIEVEMENTS_URL = "https://launcher.store.epicgames.com/graphql";
// Epic's firewalls turn some clients away with a 403 before the request is read: the achievements
// address anything that isn't the launcher, the sign-in address Node as its official builds and Docker
// images ship it. Every request names the launcher, as other open-source launchers do.
const LAUNCHER = "EpicGamesLauncher/14.0.8-22004686+++Portal+Release-Live";

const COUNTS_QUERY = `query Counts($epicAccountId: String!) {
  PlayerAchievement {
    playerAchievementGameRecords(epicAccountId: $epicAccountId) {
      records { sandboxId totalUnlocked }
    }
  }
}`;
const UNLOCKED_QUERY = `query Unlocked($epicAccountId: String!, $sandboxId: String!) {
  PlayerAchievement {
    playerAchievementGameRecordsBySandbox(epicAccountId: $epicAccountId, sandboxId: $sandboxId) {
      records {
        playerAchievements { playerAchievement { achievementName unlocked unlockDate } }
      }
    }
  }
}`;
const LIST_QUERY = `query List($sandboxId: String!, $locale: String!) {
  Achievement {
    productAchievementsRecordBySandbox(sandboxId: $sandboxId, locale: $locale) {
      achievements {
        achievement {
          name hidden unlockedDisplayName unlockedDescription unlockedIconLink XP
          rarity { percent }
        }
      }
    }
  }
}`;

// Under the 8 s a stopping server waits for its running job, so that the token a renewal brings is
// still saved.
const REQUEST_TIMEOUT_MS = 7000;
// Epic publishes no limit: two calls a second, for the whole server, stayed well clear of it.
const MIN_GAP_MS = 500;

// Each ID goes into the address, which can only get so long.
const ITEMS_PER_QUERY = 50;
const OFFERS_PER_PAGE = 200;
// A few games sell hundreds of add-ons; the game itself comes well before this many.
const MAX_OFFERS = 1000;
const BASE_EDITION = "games/edition/base";
// A token about to end would be turned down by the time the request arrives.
const TOKEN_MARGIN_MS = 5 * 60_000;
const DEFAULT_TOKEN_LIFETIME_S = 3600;

const pace = createPacer(MIN_GAP_MS);

/** Carries a reason and no response text, so that logging it can't leak a token. */
export class EpicError extends Error {
  constructor(public readonly reason: string) {
    super(`Epic Games request failed: ${reason}`);
  }
}

/** Epic asked to slow down; `retryAfterMs` is its own wait, when it named one. */
export class EpicRateLimitError extends EpicError {
  constructor(public readonly retryAfterMs: number | undefined) {
    super("429");
  }
}

/** The one-time code was used already, or its few minutes ran out. */
export class EpicCodeError extends Error {
  constructor() {
    super("Epic Games no longer takes the sign-in code");
  }
}

/**
 * Epic no longer takes the person's sign-in: it was revoked, or the client ID itself was turned
 * off, which only a new version of the server can mend.
 */
export class EpicSignInError extends Error {
  constructor(public readonly kind: "revoked" | "client_disabled") {
    super(
      kind === "revoked"
        ? "Epic Games refused the sign-in"
        : "Epic Games turned off this way of signing in",
    );
  }
}

export interface EpicAccount {
  accountId: string;
  displayName: string;
  refreshToken: string;
}

/** Where one person's sign-in is kept: Epic replaces it on every renewal. */
export interface EpicSession {
  /** Renewals of one session go one at a time. */
  id: string;
  /** Read right before the request, so a renewal never goes with a token already replaced. */
  refreshToken(): string;
  saveRefreshToken(token: string): void;
}

/** One thing the person owns: a game, an add-on, a wallpaper. Its real name is in the catalog. */
export interface EpicLibraryRecord {
  appName: string;
  namespace: string;
  catalogItemId: string;
  /** When the person got it. */
  acquiredAt: Date | null;
}

/** An achievement as everyone sees it. */
export interface EpicAchievement {
  id: string;
  hidden: boolean;
  name: string;
  detail: string;
  iconUrl: string | null;
  points: number | null;
  /** The share of all players who have it, in percent. */
  rate: number | null;
}

interface RawAchievement {
  name?: unknown;
  hidden?: unknown;
  unlockedDisplayName?: unknown;
  unlockedDescription?: unknown;
  unlockedIconLink?: unknown;
  XP?: unknown;
  rarity?: { percent?: unknown } | null;
}

interface RawAchievements {
  Achievement?: {
    productAchievementsRecordBySandbox?: {
      achievements?: { achievement?: RawAchievement | null }[] | null;
    } | null;
  } | null;
}

interface RawCounts {
  PlayerAchievement?: {
    playerAchievementGameRecords?: {
      records?: { sandboxId?: unknown; totalUnlocked?: unknown }[] | null;
    } | null;
  } | null;
}

interface RawUnlocked {
  PlayerAchievement?: {
    playerAchievementGameRecordsBySandbox?: {
      records?:
        | {
            playerAchievements?:
              | {
                  playerAchievement?: {
                    achievementName?: unknown;
                    unlocked?: unknown;
                    unlockDate?: unknown;
                  } | null;
                }[]
              | null;
          }[]
        | null;
    } | null;
  } | null;
}

interface RawToken {
  access_token?: unknown;
  expires_in?: unknown;
  errorCode?: unknown;
  refresh_token?: unknown;
  account_id?: unknown;
  displayName?: unknown;
}

interface RawLibrary {
  records?: Record<string, unknown>[];
  responseMetadata?: { nextCursor?: unknown };
}

interface RawCatalogItem {
  title?: unknown;
  categories?: { path?: unknown }[];
  mainGameItem?: unknown;
}

interface RawOffers {
  elements?: { id?: unknown; categories?: { path?: unknown }[] }[];
  paging?: { total?: unknown };
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const paths = (categories: { path?: unknown }[] | undefined) =>
  (categories ?? []).flatMap(({ path }) => (isText(path) ? [path] : []));

/** The wait is in seconds, or a date. */
function retryAfterMs(response: Response, now: number): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** Talks to Epic as the people signed in. `wait` is shared: every call comes from one server. */
export function createEpicClient(
  fetch: Fetch,
  wait: Pace = pace,
  now: () => number = () => Date.now(),
  /** Told of every request about to go to Epic, sign-ins included, for the daily count. */
  onRequest: () => void = () => undefined,
) {
  // What each session's requests go with. Only ever in memory: it opens the person's account.
  const access = new Map<string, { token: string; expiresAt: number }>();
  // The last renewal of each session, which the next one waits for.
  const renewals = new Map<string, Promise<unknown>>();

  async function requestToken(
    fields: Record<string, string>,
    signal: AbortSignal,
  ): Promise<
    | { ok: true; account: EpicAccount; access: { token: string; expiresAt: number } | undefined }
    | { ok: false; status: number; code: string }
  > {
    let response: Response;
    let body: RawToken | null;
    onRequest();
    try {
      response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": LAUNCHER,
        },
        body: new URLSearchParams({ ...fields, token_type: "eg1" }).toString(),
        signal,
      });
    } catch {
      // Its text can quote the request, and with it a token.
      throw new EpicError(signal.aborted ? "timeout" : "network");
    }
    if (response.status === 429) throw new EpicRateLimitError(retryAfterMs(response, now()));
    try {
      body = (await response.json()) as RawToken | null;
    } catch {
      throw new EpicError(response.ok ? "invalid response" : String(response.status));
    }
    if (!response.ok) {
      const code = body?.errorCode;
      return { ok: false, status: response.status, code: isText(code) ? code : "" };
    }
    if (!isText(body?.refresh_token) || !isText(body.account_id)) {
      throw new EpicError("invalid response");
    }
    return {
      ok: true,
      account: {
        accountId: body.account_id,
        displayName: isText(body.displayName) ? body.displayName : body.account_id,
        refreshToken: body.refresh_token,
      },
      access: isText(body.access_token)
        ? {
            token: body.access_token,
            expiresAt:
              now() +
              (typeof body.expires_in === "number" ? body.expires_in : DEFAULT_TOKEN_LIFETIME_S) *
                1000 -
              TOKEN_MARGIN_MS,
          }
        : undefined,
    };
  }

  /** Epic's own refusals name themselves; an overload or a proxy's page says nothing of the sign-in. */
  function refusal(status: number, code: string): EpicSignInError | undefined {
    if (status >= 500 || status === 429 || status === 408) return undefined;
    if (/invalid_client|client_disabled/u.test(code)) return new EpicSignInError("client_disabled");
    return /^errors\.com\.epicgames\.(?:account|common\.oauth)\./u.test(code)
      ? new EpicSignInError("revoked")
      : undefined;
  }

  /** Epic's name for the refusal is no secret, and tells the admin what its answer was. */
  const unexpected = (status: number, code: string) =>
    new EpicError(
      /^errors\.com\.epicgames\.[\w.]{1,100}$/u.test(code)
        ? `${String(status)} ${code}`
        : String(status),
    );

  async function refresh(session: EpicSession, signal: AbortSignal): Promise<EpicAccount> {
    await wait(signal);
    // Only its own timeout ends it: given up halfway, the token Epic has just replaced the old one
    // with would be lost, and the person would have to sign in again.
    const answer = await requestToken(
      { grant_type: "refresh_token", refresh_token: session.refreshToken() },
      AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    );
    if (!answer.ok) {
      throw refusal(answer.status, answer.code) ?? unexpected(answer.status, answer.code);
    }
    // Before anything else: the old one may stop working.
    session.saveRefreshToken(answer.account.refreshToken);
    if (answer.access) access.set(session.id, answer.access);
    else access.delete(session.id);
    return answer.account;
  }

  /** Renews the sign-in, one renewal of a session at a time. */
  async function renew(session: EpicSession, signal: AbortSignal): Promise<EpicAccount> {
    const before = renewals.get(session.id) ?? Promise.resolve();
    const mine = before.then(
      () => refresh(session, signal),
      () => refresh(session, signal),
    );
    renewals.set(session.id, mine);
    try {
      return await mine;
    } finally {
      if (renewals.get(session.id) === mine) renewals.delete(session.id);
    }
  }

  async function accessToken(session: EpicSession, signal: AbortSignal): Promise<string> {
    const known = access.get(session.id);
    if (known !== undefined && known.expiresAt > now()) return known.token;
    await renew(session, signal);
    const fresh = access.get(session.id);
    if (fresh === undefined) throw new EpicError("no access token");
    return fresh.token;
  }

  /**
   * The answer's body, or undefined when Epic has nothing at this address. Without a session it
   * asks for what anyone may see.
   */
  async function get(
    session: EpicSession | undefined,
    url: string,
    signal: AbortSignal,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<unknown> {
    const token = session && (await accessToken(session, signal));
    await wait(signal);
    onRequest();
    const limit = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          "User-Agent": LAUNCHER,
          ...(token !== undefined && { Authorization: `Bearer ${token}` }),
        },
        signal: limit,
      });
    } catch {
      throw new EpicError(limit.aborted ? "timeout" : "network");
    }
    if (response.status === 429) throw new EpicRateLimitError(retryAfterMs(response, now()));
    if (response.status === 404) return undefined;
    // The token can end early; the next attempt renews the sign-in first.
    if (response.status === 401 && session) access.delete(session.id);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (response.ok) throw new EpicError(limit.aborted ? "timeout" : "invalid response");
    }
    if (response.ok) return body;
    // A refusal in Epic's own words is its answer about this address, and asking again won't
    // change it. A proxy's page or an overload says nothing.
    const code = (body as { errorCode?: unknown } | null | undefined)?.errorCode;
    const isAnswer =
      response.status < 500 &&
      response.status !== 401 &&
      response.status !== 408 &&
      isText(code) &&
      code.startsWith("errors.com.epicgames.");
    if (isAnswer) return undefined;
    throw new EpicError(String(response.status));
  }

  /** Asks the launcher's own service, which answers 200 even when it couldn't tell. */
  async function askLauncher(
    session: EpicSession | undefined,
    query: string,
    variables: Record<string, string>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const answer = (await get(session, ACHIEVEMENTS_URL, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    })) as { data?: unknown; errors?: unknown } | null | undefined;
    if (!answer?.data || answer.errors) throw new EpicError("invalid response");
    return answer.data;
  }

  return {
    /** Signs in with the one-time code from Epic's page. */
    async signIn(code: string, signal: AbortSignal): Promise<EpicAccount> {
      try {
        await wait(signal);
      } catch {
        throw new EpicError("timeout");
      }
      const answer = await requestToken({ grant_type: "authorization_code", code }, signal);
      if (answer.ok) return answer.account;
      if (answer.code.endsWith(".authorization_code_not_found")) throw new EpicCodeError();
      const refused = refusal(answer.status, answer.code);
      if (refused?.kind === "client_disabled") throw refused;
      throw unexpected(answer.status, answer.code);
    },

    /** Renews the sign-in, which moves its end a year ahead, and answers with the account. */
    renew,

    /** Drops what is in memory of a sign-in that ended or was replaced. */
    forget(sessionId: string): void {
      access.delete(sessionId);
    },

    /** Everything the person owns, add-ons and all. */
    async library(session: EpicSession, signal: AbortSignal): Promise<EpicLibraryRecord[]> {
      const records = new Map<string, EpicLibraryRecord>();
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (;;) {
        const query = new URLSearchParams({ includeMetadata: "true" });
        if (cursor !== undefined) query.set("cursor", cursor);
        const page = (await get(session, `${LIBRARY_URL}/items?${query.toString()}`, signal)) as
          RawLibrary | null | undefined;
        // Half a library must not pass for a whole one.
        if (!Array.isArray(page?.records)) throw new EpicError("invalid response");
        for (const { appName, namespace, catalogItemId, acquisitionDate } of page.records) {
          if (!isText(appName) || !isText(namespace) || !isText(catalogItemId)) continue;
          const acquired = isText(acquisitionDate) ? Date.parse(acquisitionDate) : Number.NaN;
          records.set(appName, {
            appName,
            namespace,
            catalogItemId,
            acquiredAt: Number.isNaN(acquired) ? null : new Date(acquired),
          });
        }
        const next = page.responseMetadata?.nextCursor;
        if (!isText(next) || seen.has(next)) return [...records.values()];
        seen.add(next);
        cursor = next;
      }
    },

    /** What the catalog says of these items of one namespace, by ID; unknown ones are left out. */
    async catalogItems(
      session: EpicSession,
      namespace: string,
      ids: string[],
      signal: AbortSignal,
    ): Promise<Map<string, EpicCatalogItem>> {
      const found = new Map<string, EpicCatalogItem>();
      for (const batch of chunk(ids, ITEMS_PER_QUERY)) {
        const query = new URLSearchParams(batch.map((id): [string, string] => ["id", id]));
        for (const [name, value] of [
          ["includeMainGameDetails", "true"],
          ["country", "US"],
          ["locale", "en"],
        ] as const) {
          query.set(name, value);
        }
        const items = ((await get(
          session,
          `${CATALOG_URL}/${encodeURIComponent(namespace)}/bulk/items?${query.toString()}`,
          signal,
        )) ?? {}) as Record<string, RawCatalogItem | null>;
        for (const id of batch) {
          const item = items[id];
          if (!item || !isText(item.title)) continue;
          found.set(id, {
            title: item.title.trim(),
            categories: paths(item.categories),
            hasMainGame: item.mainGameItem !== undefined && item.mainGameItem !== null,
          });
        }
      }
      return found;
    },

    /** Whole minutes by `appName`. A game never started isn't there. */
    async minutesPlayed(
      session: EpicSession,
      accountId: string,
      signal: AbortSignal,
    ): Promise<Map<string, number>> {
      const rows = await get(
        session,
        `${LIBRARY_URL}/playtime/account/${encodeURIComponent(accountId)}/all`,
        signal,
      );
      if (!Array.isArray(rows)) throw new EpicError("invalid response");
      const minutes = new Map<string, number>();
      for (const row of rows as { artifactId?: unknown; totalTime?: unknown }[]) {
        if (!isText(row.artifactId) || typeof row.totalTime !== "number") continue;
        // Epic counts seconds.
        minutes.set(row.artifactId, Math.max(0, Math.floor(row.totalTime / 60)));
      }
      return minutes;
    },

    /** How many achievements the person has, by namespace; only games they started are there. */
    async unlockedCounts(
      session: EpicSession,
      accountId: string,
      signal: AbortSignal,
    ): Promise<Map<string, number>> {
      const variables = { epicAccountId: accountId };
      const data = (await askLauncher(session, COUNTS_QUERY, variables, signal)) as RawCounts;
      const records = data.PlayerAchievement?.playerAchievementGameRecords?.records ?? [];
      return new Map(
        records.flatMap(({ sandboxId, totalUnlocked }) =>
          isText(sandboxId) && typeof totalUnlocked === "number"
            ? [[sandboxId, totalUnlocked]]
            : [],
        ),
      );
    },

    /** When the person unlocked each achievement of a game, by its ID: null for no known date. */
    async unlocked(
      session: EpicSession,
      accountId: string,
      namespace: string,
      signal: AbortSignal,
    ): Promise<Map<string, Date | null>> {
      const variables = { epicAccountId: accountId, sandboxId: namespace };
      const data = (await askLauncher(session, UNLOCKED_QUERY, variables, signal)) as RawUnlocked;
      const records = data.PlayerAchievement?.playerAchievementGameRecordsBySandbox?.records ?? [];
      const found = new Map<string, Date | null>();
      for (const { playerAchievements } of records) {
        for (const { playerAchievement: item } of playerAchievements ?? []) {
          if (!isText(item?.achievementName) || item.unlocked !== true) continue;
          const at = isText(item.unlockDate) ? Date.parse(item.unlockDate) : Number.NaN;
          found.set(item.achievementName, Number.isNaN(at) ? null : new Date(at));
        }
      }
      return found;
    },

    /**
     * A game's achievements in the given language, in English where Epic has no translation. Empty
     * for a game without any. Needs no sign-in: they are the same for everyone.
     */
    async achievements(
      namespace: string,
      language: "en" | "ru",
      signal: AbortSignal,
    ): Promise<EpicAchievement[]> {
      const variables = { sandboxId: namespace, locale: language };
      const data = (await askLauncher(undefined, LIST_QUERY, variables, signal)) as RawAchievements;
      const list = data.Achievement?.productAchievementsRecordBySandbox?.achievements ?? [];
      return list.flatMap(({ achievement: item }) => {
        if (!item || !isText(item.name)) return [];
        const percent = item.rarity?.percent;
        return [
          {
            id: item.name,
            hidden: item.hidden === true,
            name: isText(item.unlockedDisplayName) ? item.unlockedDisplayName : item.name,
            detail: isText(item.unlockedDescription) ? item.unlockedDescription : "",
            iconUrl: isText(item.unlockedIconLink) ? item.unlockedIconLink : null,
            points: typeof item.XP === "number" ? item.XP : null,
            rate: typeof percent === "number" ? percent : null,
          },
        ];
      });
    },

    /**
     * The store offer that sells the game itself, which is what IGDB knows a game by. Undefined
     * when nothing in the namespace is on sale any more.
     */
    async baseOffer(
      session: EpicSession,
      namespace: string,
      signal: AbortSignal,
    ): Promise<string | undefined> {
      for (let start = 0; start < MAX_OFFERS; start += OFFERS_PER_PAGE) {
        const query = new URLSearchParams({
          status: "ACTIVE",
          country: "US",
          locale: "en",
          start: String(start),
          count: String(OFFERS_PER_PAGE),
        });
        const page = (await get(
          session,
          `${CATALOG_URL}/${encodeURIComponent(namespace)}/offers?${query.toString()}`,
          signal,
        )) as RawOffers | null | undefined;
        const offers = page?.elements ?? [];
        const base = offers.find(
          ({ id, categories }) => isText(id) && paths(categories).includes(BASE_EDITION),
        );
        if (isText(base?.id)) return base.id;
        const total = page?.paging?.total;
        if (offers.length === 0 || typeof total !== "number" || start + OFFERS_PER_PAGE >= total) {
          return undefined;
        }
      }
      return undefined;
    },
  };
}

export type EpicClient = ReturnType<typeof createEpicClient>;
