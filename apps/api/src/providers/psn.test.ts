import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPsnClient } from "./psn.js";

const REDIRECT = "com.scee.psxandroid.scecompcall://redirect";

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

function sony(): typeof globalThis.fetch {
  return (input) => {
    const url = addressOf(input);
    if (url.includes("/oauth/authorize")) {
      return Promise.resolve(
        new Response(null, { status: 302, headers: { location: `${REDIRECT}/?code=v3.x` } }),
      );
    }
    if (url.includes("/oauth/token")) {
      return Promise.resolve(Response.json({ access_token: "token", expires_in: 3599 }));
    }
    return Promise.resolve(
      Response.json({ profile: { accountId: "1", onlineId: "Someone", avatarUrls: [] } }),
    );
  };
}

describe("the PlayStation client", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("leaves two seconds between calls to Sony, across every client of the server", async () => {
    const calls: number[] = [];
    const fetch = sony();
    const counted: typeof globalThis.fetch = (input, init) => {
      calls.push(Date.now());
      return fetch(input, init);
    };
    // Two syncs at once share the server's one allowance.
    const first = createPsnClient(counted);
    const second = createPsnClient(counted);

    const done = Promise.all([
      first.profile("npsso", "Someone"),
      second.profile("npsso", "Someone"),
    ]);
    await vi.runAllTimersAsync();
    await done;

    expect(calls).toHaveLength(6);
    for (let index = 1; index < calls.length; index += 1) {
      expect((calls[index] ?? 0) - (calls[index - 1] ?? 0)).toBeGreaterThanOrEqual(2000);
    }
  });

  it("signs in once an hour, not for every call", async () => {
    let signIns = 0;
    const fetch = sony();
    const client = createPsnClient(
      (input, init) => {
        if (addressOf(input).includes("/oauth/authorize")) signIns += 1;
        return fetch(input, init);
      },
      () => Promise.resolve(),
    );

    await client.profile("npsso", "Someone");
    await client.profile("npsso", "Someone");

    expect(signIns).toBe(1);
  });
});
