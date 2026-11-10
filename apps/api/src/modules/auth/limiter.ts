interface Window {
  limit: number;
  windowMs: number;
}

export interface AttemptLimiter {
  /** Counts the attempt. Returns the seconds left to wait if it is refused, otherwise 0. */
  begin(key: string): number;
  /** Forgets the attempts on this key. */
  succeed(key: string): void;
}

export interface Limits {
  signIn: AttemptLimiter;
  currentPassword: AttemptLimiter;
}

/**
 * Attempts count before the password is checked, so parallel requests can't all
 * slip through while the slow hash runs. A server-wide window, when given, also
 * caps how many keys can pile up here.
 */
export function createAttemptLimiter(
  { perKey, onServer: serverWindow }: { perKey: Window; onServer?: Window },
  now: () => number = Date.now,
): AttemptLimiter {
  const byKey = new Map<string, number[]>();
  let onServer: number[] = [];

  const secondsUntil = (moment: number) => Math.ceil((moment - now()) / 1000);

  return {
    begin(key) {
      const time = now();
      if (serverWindow) {
        onServer = onServer.filter((at) => at > time - serverWindow.windowMs);
        const [oldestOnServer] = onServer;
        if (oldestOnServer !== undefined && onServer.length >= serverWindow.limit) {
          return secondsUntil(oldestOnServer + serverWindow.windowMs);
        }
      }

      for (const [other, attempts] of byKey) {
        const recent = attempts.filter((at) => at > time - perKey.windowMs);
        if (recent.length > 0) byKey.set(other, recent);
        else byKey.delete(other);
      }
      const attempts = byKey.get(key) ?? [];
      const [oldest] = attempts;
      if (oldest !== undefined && attempts.length >= perKey.limit) {
        return secondsUntil(oldest + perKey.windowMs);
      }

      if (serverWindow) onServer.push(time);
      byKey.set(key, [...attempts, time]);
      return 0;
    },
    succeed(key) {
      byKey.delete(key);
    },
  };
}

/**
 * Sign-in is keyed by address and never by IP, which a client can forge through
 * forwarding headers. Anyone can reach it, hence the server-wide window.
 *
 * Checking the current password in settings is keyed by user id: the address can
 * be changed there, the id can't. It needs a session, so the keys are bounded by
 * the number of people and a server-wide window isn't needed. Someone holding a
 * stolen session can still guess, so the limit is lower than on sign-in, where
 * the person is still trying to remember the password.
 */
export function createLimits(now: () => number = Date.now): Limits {
  return {
    signIn: createAttemptLimiter(
      {
        perKey: { limit: 10, windowMs: 15 * 60_000 },
        onServer: { limit: 60, windowMs: 60_000 },
      },
      now,
    ),
    currentPassword: createAttemptLimiter({ perKey: { limit: 5, windowMs: 15 * 60_000 } }, now),
  };
}
