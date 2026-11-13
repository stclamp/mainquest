import { describe, expect, it, vi } from "vitest";
import { createSteamStore, decodeEntities, SteamStoreError } from "./steam-store.js";

// A Russian word, kept as escapes.
const RUSSIAN = "\u041f\u0440\u0438\u0432\u0435\u0442";

const noWait = () => Promise.resolve();
const signal = () => AbortSignal.timeout(1000);

const storeWith = (response: () => Response | Promise<Response>) =>
  createSteamStore(
    vi.fn(() => Promise.resolve(response())),
    noWait,
  );

describe("decodeEntities", () => {
  it("reads named and numbered entities, and leaves unknown ones alone", () => {
    expect(decodeEntities("&laquo;A&raquo; &amp; &#8212; &#x2122; &bogus; &#0;")).toBe(
      "&laquo;A&raquo; & — ™ &bogus; &#0;",
    );
  });
});

describe("russianSummary", () => {
  it("gives the text when it has Cyrillic letters", async () => {
    const store = storeWith(() =>
      Response.json({ "1": { success: true, data: { short_description: ` ${RUSSIAN} ` } } }),
    );
    await expect(store.russianSummary("1", signal())).resolves.toBe(RUSSIAN);
  });

  it("gives nothing for an English fallback, an unknown app or a missing text", async () => {
    const answers = [
      { "1": { success: true, data: { short_description: "Hello." } } },
      { "1": { success: false } },
      { "1": { success: true, data: {} } },
      null,
    ];
    for (const answer of answers) {
      await expect(
        storeWith(() => Response.json(answer)).russianSummary("1", signal()),
      ).resolves.toBeNull();
    }
  });

  it("throws on a failed answer, without its text", async () => {
    const store = storeWith(() => new Response("secret page", { status: 429 }));
    const error = await store.russianSummary("1", signal()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SteamStoreError);
    expect((error as Error).message).toBe("Steam store request failed: 429");
  });
});
