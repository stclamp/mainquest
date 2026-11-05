const EMAIL_LIMIT = 10;
const EMAIL_WINDOW_MS = 15 * 60_000;
const SERVER_LIMIT = 60;
const SERVER_WINDOW_MS = 60_000;

export interface SignInLimiter {
  /** Counts the attempt. Returns the seconds left to wait if it is refused, otherwise 0. */
  begin(email: string): number;
  /** Forgets the attempts on this address. */
  succeed(email: string): void;
}

/**
 * Keyed by address and never by IP, which a client can forge through forwarding
 * headers. Attempts count before the password is checked, so parallel requests
 * can't all slip through while the slow hash runs. The server-wide limit also
 * caps how many addresses can pile up here.
 */
export function createSignInLimiter(now: () => number = Date.now): SignInLimiter {
  const byEmail = new Map<string, number[]>();
  let onServer: number[] = [];

  const secondsUntil = (moment: number) => Math.ceil((moment - now()) / 1000);

  return {
    begin(email) {
      const time = now();
      onServer = onServer.filter((at) => at > time - SERVER_WINDOW_MS);
      const [oldestOnServer] = onServer;
      if (oldestOnServer !== undefined && onServer.length >= SERVER_LIMIT) {
        return secondsUntil(oldestOnServer + SERVER_WINDOW_MS);
      }

      for (const [key, attempts] of byEmail) {
        const recent = attempts.filter((at) => at > time - EMAIL_WINDOW_MS);
        if (recent.length > 0) byEmail.set(key, recent);
        else byEmail.delete(key);
      }
      const attempts = byEmail.get(email) ?? [];
      const [oldest] = attempts;
      if (oldest !== undefined && attempts.length >= EMAIL_LIMIT) {
        return secondsUntil(oldest + EMAIL_WINDOW_MS);
      }

      onServer.push(time);
      byEmail.set(email, [...attempts, time]);
      return 0;
    },
    succeed(email) {
      byEmail.delete(email);
    },
  };
}
