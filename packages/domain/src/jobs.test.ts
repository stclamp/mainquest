import { describe, expect, it } from "vitest";
import { nextDailyRun, retryDelayMs } from "./jobs.js";

describe("retryDelayMs", () => {
  it("waits 30 s, 2 min, 8 min and 32 min after the first four failures", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 120_000, 480_000, 1_920_000]);
  });
});

describe("nextDailyRun", () => {
  const at = (text: string) => new Date(text);

  it("picks today while the time is still ahead", () => {
    expect(nextDailyRun(at("2026-11-10T01:00:00"), { hour: 4, minute: 30 })).toEqual(
      at("2026-11-10T04:30:00"),
    );
  });

  it("picks tomorrow once the time has come", () => {
    expect(nextDailyRun(at("2026-11-10T04:30:00"), { hour: 4, minute: 30 })).toEqual(
      at("2026-11-11T04:30:00"),
    );
  });
});
