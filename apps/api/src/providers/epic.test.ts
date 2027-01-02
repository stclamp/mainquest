import { describe, expect, it, vi } from "vitest";
import {
  createEpicClient,
  EpicCodeError,
  EpicError,
  EpicRateLimitError,
  EpicSignInError,
} from "./epic.js";
import type { EpicSession } from "./epic.js";

const noWait = () => Promise.resolve();
const signal = () => AbortSignal.timeout(5000);

const refuse = (errorCode: string, status = 400) => Response.json({ errorCode }, { status });

const signedIn = (refreshToken: string) =>
  Response.json({
    access_token: `access-of-${refreshToken}`,
    refresh_token: refreshToken,
    account_id: "0a1b2c",
    displayName: "QuietComet",
  });

function memorySession(token = "refresh-0"): EpicSession & { token: string } {
  return {
    id: "c1",
    token,
    refreshToken() {
      return this.token;
    },
    saveRefreshToken(next) {
      this.token = next;
    },
  };
}

/** Answers in turn, noting the form each request came with. */
function epic(answers: (() => Response | Promise<Response>)[]) {
  const forms: URLSearchParams[] = [];
  const client = createEpicClient((_, init) => {
    forms.push(new URLSearchParams(typeof init?.body === "string" ? init.body : ""));
    const answer = answers.shift();
    return answer ? Promise.resolve(answer()) : Promise.reject(new Error("unexpected request"));
  }, noWait);
  return { client, forms };
}

describe("renewing an Epic sign-in", () => {
  it("goes with the token the renewal before it brought", async () => {
    const { client, forms } = epic([() => signedIn("refresh-1"), () => signedIn("refresh-2")]);
    const session = memorySession();

    await client.renew(session, signal());
    await client.renew(session, signal());

    expect(forms.map((form) => form.get("refresh_token"))).toEqual(["refresh-0", "refresh-1"]);
    expect(session.token).toBe("refresh-2");
  });

  it("goes one at a time for one person, so two at once don't use the same token", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client, forms } = epic([
      async () => {
        await held;
        return signedIn("refresh-1");
      },
      () => signedIn("refresh-2"),
    ]);
    const session = memorySession();

    const both = [client.renew(session, signal()), client.renew(session, signal())];
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(forms).toHaveLength(1);
    release();
    await Promise.all(both);

    expect(forms.map((form) => form.get("refresh_token"))).toEqual(["refresh-0", "refresh-1"]);
  });

  it("still runs after the one before it failed", async () => {
    const { client } = epic([() => new Response("", { status: 503 }), () => signedIn("refresh-1")]);
    const session = memorySession();

    const [first, second] = await Promise.allSettled([
      client.renew(session, signal()),
      client.renew(session, signal()),
    ]);

    expect([first.status, second.status]).toEqual(["rejected", "fulfilled"]);
  });

  it.each([
    ["errors.com.epicgames.account.auth_token.invalid_refresh_token", "revoked"],
    ["errors.com.epicgames.account.invalid_client_credentials", "client_disabled"],
    ["errors.com.epicgames.account.client_disabled", "client_disabled"],
  ])("takes %s for a sign-in that ended", async (code, kind) => {
    const { client } = epic([() => refuse(code)]);
    const error: unknown = await client.renew(memorySession(), signal()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EpicSignInError);
    expect((error as EpicSignInError).kind).toBe(kind);
  });

  it.each([
    ["a server error", () => refuse("errors.com.epicgames.account.server_error", 500)],
    ["too many requests", () => refuse("errors.com.epicgames.account.throttled", 429)],
    ["a proxy's page", () => new Response("<html>", { status: 403 })],
    ["an answer without a token", () => Response.json({ account_id: "0a1b2c" })],
    ["no network", () => Promise.reject(new Error("getaddrinfo refresh-0"))],
  ])("keeps the sign-in through %s", async (_, answer) => {
    const { client } = epic([answer]);
    const session = memorySession();
    const error: unknown = await client.renew(session, signal()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EpicError);
    expect((error as EpicError).message).not.toContain("refresh-0");
    expect(session.token).toBe("refresh-0");
  });
});

describe("requests to Epic", () => {
  it("name the launcher, or its firewall turns them away", async () => {
    const agents: (string | null)[] = [];
    const client = createEpicClient((_, init) => {
      agents.push(new Headers(init?.headers).get("user-agent"));
      return Promise.resolve(
        agents.length < 3 ? signedIn("refresh-1") : Response.json({ records: [] }),
      );
    }, noWait);
    const session = memorySession();

    await client.signIn("code", signal());
    await client.renew(session, signal());
    await client.library(session, signal());

    expect(agents).toHaveLength(3);
    for (const agent of agents) expect(agent).toMatch(/^EpicGamesLauncher\//);
  });
});

describe("signing in to Epic with a code", () => {
  it("tells a used code from Epic not answering", async () => {
    const used = epic([
      () => refuse("errors.com.epicgames.account.oauth.authorization_code_not_found"),
    ]);
    await expect(used.client.signIn("code", signal())).rejects.toBeInstanceOf(EpicCodeError);

    const down = epic([() => new Response("", { status: 502 })]);
    await expect(down.client.signIn("code", signal())).rejects.toBeInstanceOf(EpicError);
  });

  it("gives up when its time runs out", async () => {
    const client = createEpicClient(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
      noWait,
    );
    await expect(client.signIn("code", AbortSignal.timeout(10))).rejects.toMatchObject({
      reason: "timeout",
    });
  });
});

describe("asking Epic for a person's games", () => {
  /** Signed in, then answers in turn, noting each address. */
  function asking(answers: (() => Response)[], wait: typeof noWait | undefined = noWait) {
    const urls: URL[] = [];
    const sentAt: number[] = [];
    const client = createEpicClient((input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      sentAt.push(Date.now());
      if (url.pathname.endsWith("/oauth/token")) return Promise.resolve(signedIn("refresh-1"));
      urls.push(url);
      const answer = answers.shift();
      return answer ? Promise.resolve(answer()) : Promise.reject(new Error("unexpected request"));
    }, wait);
    return { client, urls, sentAt };
  }

  const offers = (total: number, elements: unknown[]) => () =>
    Response.json({ elements, paging: { total } });
  const addOn = { id: "addon", categories: [{ path: "addons" }] };
  const base = { id: "base", categories: [{ path: "games" }, { path: "games/edition/base" }] };

  it("keeps half a second between requests", async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      const fresh = await import("./epic.js");
      const sentAt: number[] = [];
      const client = fresh.createEpicClient((input) => {
        sentAt.push(Date.now());
        const url = input instanceof Request ? input.url : input.toString();
        return Promise.resolve(
          url.endsWith("/oauth/token") ? signedIn("refresh-1") : Response.json([]),
        );
      });
      const session = memorySession();
      const asked = Promise.all([
        client.minutesPlayed(session, "0a1b2c", new AbortController().signal),
        client.minutesPlayed(
          { ...memorySession(), id: "c2" },
          "3d4e5f",
          new AbortController().signal,
        ),
      ]);
      await vi.advanceTimersByTimeAsync(5000);
      await asked;

      expect(sentAt).toHaveLength(4);
      const gaps = sentAt.slice(1).map((time, index) => time - (sentAt[index] ?? 0));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(500);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes through the offers until the base game's", async () => {
    const { client, urls } = asking([offers(500, [addOn]), offers(500, [addOn, base])]);
    expect(await client.baseOffer(memorySession(), "ns", signal())).toBe("base");
    expect(urls.map(({ searchParams }) => searchParams.get("start"))).toEqual(["0", "200"]);
  });

  it("gives up on a game without one, and after a thousand offers", async () => {
    const few = asking([offers(1, [addOn])]);
    expect(await few.client.baseOffer(memorySession(), "ns", signal())).toBeUndefined();
    const none = asking([() => new Response(null, { status: 404 })]);
    expect(await none.client.baseOffer(memorySession(), "ns", signal())).toBeUndefined();
    const many = asking(Array.from({ length: 9 }, () => offers(5000, [addOn])));
    expect(await many.client.baseOffer(memorySession(), "ns", signal())).toBeUndefined();
    expect(many.urls).toHaveLength(5);
  });

  it("asks about many items of one namespace a part at a time", async () => {
    const { client, urls } = asking([() => Response.json({}), () => Response.json({})]);
    const ids = Array.from({ length: 60 }, (_, index) => `item-${String(index)}`);
    await client.catalogItems(memorySession(), "ue", ids, signal());
    expect(urls.map(({ searchParams }) => searchParams.getAll("id").length)).toEqual([50, 10]);
  });

  it("counts whole minutes of Epic's seconds", async () => {
    const { client } = asking([() => Response.json([{ artifactId: "app", totalTime: 11_345 }])]);
    const minutes = await client.minutesPlayed(memorySession(), "0a1b2c", signal());
    expect([...minutes]).toEqual([["app", 189]]);
  });

  it("renews the sign-in after Epic turned the access token down", async () => {
    const { client, sentAt } = asking([
      () => new Response(null, { status: 401 }),
      () => Response.json([]),
    ]);
    const session = memorySession();
    await expect(client.minutesPlayed(session, "0a1b2c", signal())).rejects.toThrow("401");
    await client.minutesPlayed(session, "0a1b2c", signal());
    expect(sentAt).toHaveLength(4);
  });

  it("names the wait Epic asked for", async () => {
    const { client } = asking([
      () => new Response(null, { status: 429, headers: { "Retry-After": "90" } }),
    ]);
    const error: unknown = await client.library(memorySession(), signal()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EpicRateLimitError);
    expect((error as EpicRateLimitError).retryAfterMs).toBe(90_000);
  });
});
