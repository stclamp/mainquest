import { describe, expect, it } from "vitest";
import { saveAll } from "./images.js";

function slowStore() {
  const saved: string[] = [];
  let running = 0;
  let most = 0;
  const releases: (() => void)[] = [];
  return {
    saved,
    most: () => most,
    releaseAll() {
      while (releases.length > 0) releases.shift()?.();
    },
    store: {
      async save(_kind: string, imageId: string) {
        running += 1;
        most = Math.max(most, running);
        await new Promise<void>((resolve) => releases.push(resolve));
        saved.push(imageId);
        running -= 1;
      },
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = Array.from({ length: 10 }, (_, index) => `co${String(index)}`);

describe("saving pictures ahead", () => {
  it("keeps one download slot free for the pages people have open", async () => {
    const fake = slowStore();
    const done = saveAll(fake.store, "covers", ids, new AbortController().signal);
    // Each round lets the waiting downloads finish and the next ones start.
    while (fake.saved.length < ids.length) {
      await settle();
      fake.releaseAll();
    }
    await done;

    expect(fake.most()).toBe(3);
    expect(fake.saved).toEqual(ids);
  });

  it("stops at a shutdown and fails, so the queue runs it again", async () => {
    const fake = slowStore();
    const shutdown = new AbortController();
    const done = saveAll(fake.store, "covers", ids, shutdown.signal);
    await settle();
    shutdown.abort();
    fake.releaseAll();

    await expect(done).rejects.toThrow();
    expect(fake.saved).toEqual(["co0", "co1", "co2"]);
  });
});
