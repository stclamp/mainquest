import { setTimeout as sleep } from "node:timers/promises";

/** Spaces out calls to an outside service, however many callers ask at once. */
export function createPacer(minGapMs: number): () => Promise<void> {
  let nextSlot = 0;

  return async () => {
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + minGapMs;
    if (slot > now) await sleep(slot - now);
  };
}
