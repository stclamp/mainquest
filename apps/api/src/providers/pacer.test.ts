import { describe, expect, it } from "vitest";
import { createPacer } from "./pacer.js";

describe("createPacer", () => {
  it("spaces calls out", async () => {
    const pace = createPacer(20);
    const times: number[] = [];

    await Promise.all(
      Array.from({ length: 4 }, async () => {
        await pace();
        times.push(Date.now());
      }),
    );

    expect((times[3] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(58);
  });

  it("frees the place of a caller that gave up", async () => {
    const pace = createPacer(50);
    await pace();
    const quitters = new AbortController();
    const waiting = Promise.allSettled(Array.from({ length: 10 }, () => pace(quitters.signal)));

    quitters.abort(new Error("gave up"));
    const startedAt = Date.now();
    await pace();

    expect(Date.now() - startedAt).toBeLessThan(100);
    await waiting;
  });

  it("refuses a caller that has already given up", async () => {
    const pace = createPacer(50);

    await expect(pace(AbortSignal.abort(new Error("gave up")))).rejects.toThrow("gave up");
  });
});
