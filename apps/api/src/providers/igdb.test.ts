import { describe, expect, it, vi } from "vitest";
import { createIgdbClient } from "./igdb.js";

const KEYS = { clientId: "id", clientSecret: "secret" };

describe("IGDB client", () => {
  it("keeps 20 requests at once to four a second", { timeout: 15_000 }, async () => {
    const sentAt: number[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((input) => {
      if ((input as string).includes("twitch")) {
        return Promise.resolve(Response.json({ access_token: "token", expires_in: 5000000 }));
      }
      sentAt.push(Date.now());
      return Promise.resolve(Response.json([]));
    });
    const client = createIgdbClient(fetch, 15_000);

    await Promise.all(Array.from({ length: 10 }, () => client.search(KEYS, "hades")));

    expect(sentAt).toHaveLength(20);
    const sorted = sentAt.toSorted((a, b) => a - b);
    const seconds = ((sorted.at(-1) ?? 0) - (sorted[0] ?? 0)) / 1000;
    expect(19 / seconds).toBeLessThanOrEqual(4.05);
  });

  it("stops waiting in the queue when the time is up", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ access_token: "token", expires_in: 5000000 })),
    );
    const client = createIgdbClient(fetch, 300);
    const startedAt = Date.now();

    await Promise.allSettled(Array.from({ length: 20 }, () => client.search(KEYS, "hades")));

    // Served one by one, this queue would take ten seconds.
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });
});
