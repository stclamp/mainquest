import { describe, expect, it } from "vitest";
import { createEpicClient, EpicCodeError, EpicError, EpicSignInError } from "./epic.js";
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
