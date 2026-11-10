const FIRST_RETRY_MS = 30_000;
const RETRY_GROWTH = 4;

/** How long to wait before running a job again after its `attempts`-th failure: 30 s, 2 min, 8 min… */
export function retryDelayMs(attempts: number): number {
  return FIRST_RETRY_MS * RETRY_GROWTH ** Math.max(0, attempts - 1);
}

export interface TimeOfDay {
  hour: number;
  minute: number;
}

/** The next moment after `now` that shows `time` on the server's clock. */
export function nextDailyRun(now: Date, { hour, minute }: TimeOfDay): Date {
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
}
