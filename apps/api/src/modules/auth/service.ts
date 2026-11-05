import { account, hasUsers, session, user, verification } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";

const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
const ONE_DAY_S = 24 * 60 * 60;
const CREDENTIAL_PROVIDER = "credential";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "member";
}

export interface SessionInfo {
  user: SessionUser;
  token: string;
}

export interface AuthServiceOptions {
  db: Db;
  secret: string;
  baseUrl: string;
}

interface Credentials {
  email: string;
  password: string;
}

function toSessionUser(row: {
  id: string;
  name: string;
  email: string;
  role?: string | null | undefined;
}): SessionUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role === "admin" ? "admin" : "member",
  };
}

/** The library hands cookies back on its own headers, which it never sends anywhere itself. */
function forwardCookies(from: Headers, to: Headers): void {
  for (const cookie of from.getSetCookie()) {
    to.append("set-cookie", cookie);
  }
}

/**
 * The only file that talks to the auth library. Parts of what it uses are internal
 * to the library, so its version is pinned and an upgrade has to pass these tests.
 */
export function createAuthService({ db, secret, baseUrl }: AuthServiceOptions) {
  const auth = betterAuth({
    baseURL: baseUrl,
    secret,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { user, session, account, verification },
    }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: { expiresIn: THIRTY_DAYS_S, updateAge: ONE_DAY_S },
    // Its limiter only guards its own routes, which are not mounted, and trusts
    // forwarding headers. For the same reason an IP in a session would mean nothing.
    rateLimit: { enabled: false },
    advanced: { ipAddress: { disableIpTracking: true } },
    // A wrong password is routine here, and the warnings would say which addresses exist.
    logger: { level: "error" },
    plugins: [admin({ defaultRole: "member", adminRoles: ["admin"] })],
  });

  async function storedPasswordMatches(userId: string, password: string): Promise<boolean> {
    const context = await auth.$context;
    const accounts = await context.internalAdapter.findAccounts(userId);
    const hash = accounts.find((row) => row.providerId === CREDENTIAL_PROVIDER)?.password;
    return hash != null && context.password.verify({ hash, password });
  }

  async function endOtherSessions(userId: string, keepToken: string): Promise<number> {
    const context = await auth.$context;
    const sessions = await context.internalAdapter.listSessions(userId, {
      onlyActiveSessions: true,
    });
    const others = sessions.filter((row) => row.token !== keepToken);
    await Promise.all(others.map((row) => context.internalAdapter.deleteSession(row.token)));
    return others.length;
  }

  async function signIn(
    credentials: Credentials,
    requestHeaders: Headers,
    responseHeaders: Headers,
  ): Promise<SessionUser | undefined> {
    try {
      const { headers, response } = await auth.api.signInEmail({
        body: credentials,
        headers: requestHeaders,
        returnHeaders: true,
      });
      forwardCookies(headers, responseHeaders);
      return toSessionUser(response.user);
    } catch (error) {
      if (error instanceof APIError && error.statusCode === 401) return undefined;
      throw error;
    }
  }

  // Checking for users and creating one are separate steps with awaits between
  // them. One process serves everything, so a queue keeps two submissions from
  // both finding the server empty.
  let setupQueue: Promise<unknown> = Promise.resolve();

  return {
    signIn,

    async getSession(
      requestHeaders: Headers,
      responseHeaders: Headers,
    ): Promise<SessionInfo | undefined> {
      const { headers, response } = await auth.api.getSession({
        headers: requestHeaders,
        returnHeaders: true,
      });
      forwardCookies(headers, responseHeaders);
      return response
        ? { user: toSessionUser(response.user), token: response.session.token }
        : undefined;
    },

    /** Resolves to undefined when the server already has a user. */
    createFirstAdmin(
      input: Credentials & { name: string },
      requestHeaders: Headers,
      responseHeaders: Headers,
    ): Promise<SessionUser | undefined> {
      const attempt = async () => {
        if (hasUsers(db)) return undefined;
        await auth.api.createUser({ body: { ...input, role: "admin" } });
        return signIn(input, requestHeaders, responseHeaders);
      };
      const result = setupQueue.then(attempt, attempt);
      setupQueue = result.catch(() => undefined);
      return result;
    },

    async signOut(requestHeaders: Headers, responseHeaders: Headers): Promise<void> {
      const { headers } = await auth.api.signOut({
        headers: requestHeaders,
        returnHeaders: true,
      });
      forwardCookies(headers, responseHeaders);
    },

    endOtherSessions,

    async updateName(userId: string, name: string): Promise<SessionUser> {
      const context = await auth.$context;
      return toSessionUser(await context.internalAdapter.updateUser(userId, { name }));
    },

    async changeEmail(
      userId: string,
      { newEmail, currentPassword }: { newEmail: string; currentPassword: string },
    ): Promise<SessionUser | "wrong-password" | "taken"> {
      if (!(await storedPasswordMatches(userId, currentPassword))) return "wrong-password";

      const context = await auth.$context;
      const owner = await context.internalAdapter.findUserByEmail(newEmail);
      if (owner && owner.user.id !== userId) return "taken";
      return toSessionUser(await context.internalAdapter.updateUser(userId, { email: newEmail }));
    },

    /** Ends every other session, which is the point of changing a stolen password. */
    async changePassword(
      userId: string,
      keepToken: string,
      { currentPassword, newPassword }: { currentPassword: string; newPassword: string },
    ): Promise<boolean> {
      if (!(await storedPasswordMatches(userId, currentPassword))) return false;

      const context = await auth.$context;
      await context.internalAdapter.updatePassword(
        userId,
        await context.password.hash(newPassword),
      );
      await endOtherSessions(userId, keepToken);
      return true;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
