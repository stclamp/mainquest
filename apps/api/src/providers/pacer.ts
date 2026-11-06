interface Waiter {
  go: () => void;
}

/**
 * Spaces out calls to an outside service, however many callers ask at once. A caller that
 * gives up leaves the queue, so the ones behind it don't wait for a call that never happens.
 */
export function createPacer(minGapMs: number): (signal?: AbortSignal) => Promise<void> {
  const queue: Waiter[] = [];
  let nextSlot = 0;
  let timer: NodeJS.Timeout | undefined;

  function serve(): void {
    if (timer !== undefined || queue.length === 0) return;
    const wait = nextSlot - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        serve();
      }, wait);
      return;
    }
    nextSlot = Date.now() + minGapMs;
    queue.shift()?.go();
    serve();
  }

  return (signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason as Error);
        return;
      }
      const leave = () => {
        queue.splice(queue.indexOf(waiter), 1);
        reject(signal?.reason as Error);
      };
      const waiter: Waiter = {
        go() {
          signal?.removeEventListener("abort", leave);
          resolve();
        },
      };
      signal?.addEventListener("abort", leave, { once: true });
      queue.push(waiter);
      serve();
    });
}
