import { describe, expect, it, vi } from "vitest";
import { createSteamClient } from "./steam.js";

describe("Steam achievement summaries", () => {
  it("asks about a library 200 games at a time, waiting its turn before each request", async () => {
    const events: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((input) => {
      const url =
        input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
      const appIds = [...url.searchParams]
        .filter(([name]) => name.startsWith("appids["))
        .map(([, appId]) => appId);
      events.push(`request ${String(appIds.length)}`);
      return Promise.resolve(
        Response.json({
          response: { games: appIds.map((appId) => ({ appid: Number(appId) })) },
        }),
      );
    });
    const wait = vi.fn(() => {
      events.push("wait");
      return Promise.resolve();
    });
    const steam = createSteamClient(fetch, wait);

    const appIds = Array.from({ length: 450 }, (_, index) => String(index + 1));
    await steam.achievementSummaries("key", "76561197960435530", appIds);

    expect(events).toEqual(["wait", "request 200", "wait", "request 200", "wait", "request 50"]);
  });

  it("counts what was earned and leaves out games without achievements", async () => {
    // Shaped like Steam's answer of 2026-11-11.
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        Response.json({
          response: {
            games: [
              { appid: 1643320, total_achievements: 76, achievements: [{}, {}, {}] },
              { appid: 12100 },
              { appid: 570, total_achievements: 0 },
            ],
          },
        }),
      ),
    );
    const steam = createSteamClient(fetch, () => Promise.resolve());

    expect(await steam.achievementSummaries("key", "1", ["1643320", "12100", "570"])).toEqual([
      { appId: "1643320", earned: 3, total: 76 },
    ]);
  });

  it("takes an empty answer for an error rather than for no achievements", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ response: {} })),
    );
    const steam = createSteamClient(fetch, () => Promise.resolve());

    await expect(steam.achievementSummaries("key", "1", ["620"])).rejects.toThrow(
      "Steam request failed",
    );
  });
});
