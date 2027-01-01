import type { Fetch } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

// Epic has no API for a person's library, so the server signs in the way other open-source
// launchers do. These name Epic's own launcher, not an account: they are public, ship inside those
// launchers, and open nothing on their own. Access comes from each person's sign-in.
const CLIENT_ID = "34a02cf8f4414e29b15921876da36f9a";
const CLIENT_SECRET = "daafbccc737745039dffe53d94fc76cf";
const TOKEN_URL = "https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token";

// Under the 8 s a stopping server waits for its running job, so that the token a renewal brings is
// still saved.
const REQUEST_TIMEOUT_MS = 7000;
// Epic publishes no limit: two calls a second, for the whole server, stayed well clear of it.
const MIN_GAP_MS = 500;

const pace = createPacer(MIN_GAP_MS);

/** Carries a reason and no response text, so that logging it can't leak a token. */
export class EpicError extends Error {
  constructor(public readonly reason: string) {
    super(`Epic Games request failed: ${reason}`);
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

interface RawToken {
  errorCode?: unknown;
  refresh_token?: unknown;
  account_id?: unknown;
  displayName?: unknown;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Talks to Epic as the people signed in. `wait` is shared: every call comes from one server. */
export function createEpicClient(fetch: Fetch, wait: Pace = pace) {
  // The last renewal of each session, which the next one waits for.
  const renewals = new Map<string, Promise<unknown>>();

  async function requestToken(
    fields: Record<string, string>,
    signal: AbortSignal,
  ): Promise<{ ok: true; account: EpicAccount } | { ok: false; status: number; code: string }> {
    let response: Response;
    let body: RawToken | null;
    try {
      response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ ...fields, token_type: "eg1" }).toString(),
        signal,
      });
    } catch {
      // Its text can quote the request, and with it a token.
      throw new EpicError(signal.aborted ? "timeout" : "network");
    }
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
    return answer.account;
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
    async renew(session: EpicSession, signal: AbortSignal): Promise<EpicAccount> {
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
    },
  };
}

export type EpicClient = ReturnType<typeof createEpicClient>;
