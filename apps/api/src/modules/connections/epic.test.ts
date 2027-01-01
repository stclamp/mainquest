import { connection, job } from "@mainquest/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

const HOUR_MS = 3600_000;
const ADA_CODE = "a".repeat(32);
const BO_CODE = "b".repeat(32);
const ADA_AGAIN = "c".repeat(32);
const DISABLED = "errors.com.epicgames.account.client_disabled";
const INVALID_TOKEN = "errors.com.epicgames.account.auth_token.invalid_refresh_token";

const ACCOUNTS: Record<string, { id: string; name: string }> = {
  [ADA_CODE]: { id: "ada-account", name: "QuietComet" },
  [ADA_AGAIN]: { id: "ada-account", name: "QuietComet" },
  [BO_CODE]: { id: "bo-account", name: "MossyFern" },
};

let clock: Date;
let server: TestServer;
let cookie: string;
let usedCodes: Set<string>;
/** The one refresh token of each account that still works. */
let current: Map<string, string>;
let issued: number;
/** Answers in place of Epic's own, until cleared. */
let trouble: (() => Response | Promise<Response>) | undefined;
/** Runs while Epic is answering a renewal. */
let duringRenewal: (() => Promise<void>) | undefined;
let refreshedWith: string[];

const page = (code: string | null) =>
  JSON.stringify({ warning: "Do not share", authorizationCode: code, sid: null }, null, 2);
const refuse = (errorCode: string) =>
  Response.json({ errorCode, errorMessage: "Sorry" }, { status: 400 });

function tokensFor({ id, name }: { id: string; name: string }): Response {
  issued += 1;
  const refresh = `refresh-secret-${id}-${String(issued)}`;
  current.set(id, refresh);
  return Response.json({
    access_token: `access-secret-${String(issued)}`,
    refresh_token: refresh,
    account_id: id,
    displayName: name,
  });
}

const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  // An account that owns nothing: these tests are about the sign-in alone.
  if (url.includes("/library/api/public/playtime/")) return Response.json([]);
  if (url.includes("/library/api/public/items")) {
    return Response.json({ records: [], responseMetadata: {} });
  }
  const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
  if (form.get("grant_type") === "refresh_token") {
    const token = form.get("refresh_token") ?? "";
    refreshedWith.push(token);
    await duringRenewal?.();
    if (trouble) return trouble();
    const account = Object.values(ACCOUNTS).find(({ id }) => current.get(id) === token);
    return account ? tokensFor(account) : refuse(INVALID_TOKEN);
  }
  if (trouble) return trouble();
  const code = form.get("code") ?? "";
  const account = ACCOUNTS[code];
  if (!account || usedCodes.has(code)) {
    return refuse("errors.com.epicgames.account.oauth.authorization_code_not_found");
  }
  usedCodes.add(code);
  return tokensFor(account);
});

interface Connection {
  id: string;
  status: string;
  profile: string;
  displayName: string | null;
  signedInAt: string | null;
  signInDisabled: boolean;
}

const signIn = (text: string, as = cookie) =>
  server.request("/api/connections/connect-epic", { body: { text }, cookie: as });

async function signInCode(text: string): Promise<{ status: number; code: string; data?: unknown }> {
  const response = await signIn(text);
  const { code, data } = (await response.json()) as { code: string; data?: unknown };
  return { status: response.status, code, data };
}

async function card(as = cookie): Promise<Connection | null> {
  const response = await server.request("/api/connections", { cookie: as });
  const { cards } = (await response.json()) as {
    cards: { provider: string; available: boolean; connection: Connection | null }[];
  };
  const found = cards.find(({ provider }) => provider === "epic");
  expect(found?.available).toBe(true);
  return found?.connection ?? null;
}

const rows = () => server.db.select().from(connection).all();
function row() {
  const [only, ...others] = rows();
  if (!only || others.length > 0) throw new Error(`${String(rows().length)} connections`);
  return only;
}

async function runJobs() {
  for (let turn = 0; turn < 50; turn += 1) {
    if (!(await server.jobs.runNext())) return;
  }
  throw new Error("The queue never emptied");
}

/** The sync of the night after the last one. */
async function nextNight() {
  clock = new Date(clock.getTime() + 25 * HOUR_MS);
  server.jobs.enqueue("library.syncAll", {});
  await runJobs();
}

const disconnect = async () =>
  server.request("/api/connections/disconnect", { body: { id: (await card())?.id }, cookie });

beforeEach(async () => {
  clock = new Date("2027-01-01T12:00:00Z");
  usedCodes = new Set();
  current = new Map();
  issued = 0;
  trouble = undefined;
  duringRenewal = undefined;
  refreshedWith = [];
  fetch.mockClear();
  server = createTestServer({
    fetch,
    epicPace: () => Promise.resolve(),
    now: () => clock,
    serverTimeZone: "UTC",
  });
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

describe("signing in to Epic Games", () => {
  it.each([
    ["the whole text of Epic's page", page(ADA_CODE)],
    ["the code alone", ADA_CODE],
  ])("connects the account from %s", async (_, text) => {
    const response = await signIn(text);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "pending", displayName: "QuietComet" });
    await runJobs();

    expect(await card()).toMatchObject({
      status: "ok",
      profile: "QuietComet",
      displayName: "QuietComet",
      signedInAt: "2027-01-01T12:00:00.000Z",
      signInDisabled: false,
    });
  });

  it("refuses text without a code before asking Epic", async () => {
    expect(await signInCode("hello")).toMatchObject({ status: 400, code: "INVALID_TEXT" });
    expect(await signInCode(page(null))).toMatchObject({ status: 400, code: "NOT_SIGNED_IN" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says why Epic didn't let the person in, and keeps nothing", async () => {
    usedCodes.add(ADA_CODE);
    expect(await signInCode(ADA_CODE)).toMatchObject({ code: "CODE_EXPIRED" });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    trouble = () => refuse("errors.com.epicgames.oauth.corrective_action_required");
    expect(await signInCode(ADA_AGAIN)).toMatchObject({ status: 502, code: "EPIC_UNREACHABLE" });
    expect(log.mock.calls.flat().join(" ")).toContain("corrective_action_required");
    log.mockRestore();
    trouble = () => refuse(DISABLED);
    expect(await signInCode(ADA_AGAIN)).toMatchObject({ code: "SIGN_IN_DISABLED" });
    expect(rows()).toEqual([]);
  });

  it("takes no profile name in place of a sign-in", async () => {
    const response = await server.request("/api/connections/connect", {
      body: { provider: "epic", profile: "QuietComet" },
      cookie,
    });
    expect(response.status).toBe(400);
  });

  it("keeps two people's sign-ins apart", async () => {
    const member = await server.createMember(cookie);
    await signIn(ADA_CODE);
    await signIn(BO_CODE, member.cookie);
    await runJobs();
    await nextNight();

    const own = await card();
    const other = await card(member.cookie);
    expect([own?.displayName, other?.displayName]).toEqual(["QuietComet", "MossyFern"]);
    expect([own?.status, other?.status]).toEqual(["ok", "ok"]);

    for (const path of ["sync", "disconnect"]) {
      const response = await server.request(`/api/connections/${path}`, {
        body: { id: own?.id },
        cookie: member.cookie,
      });
      expect(response.status).toBe(404);
    }
    expect((await card())?.status).toBe("ok");

    // Bound to its own connection: put in another one, a sign-in can't be read.
    const stolen = rows().find(({ id }) => id === own?.id)?.credentials ?? "";
    server.db
      .update(connection)
      .set({ credentials: stolen })
      .where(eq(connection.id, other?.id ?? ""))
      .run();
    refreshedWith = [];
    await nextNight();
    expect((await card(member.cookie))?.status).toBe("signed_out");
    expect(refreshedWith).toHaveLength(1);
  });
});

describe("keeping the Epic sign-in alive", () => {
  it("renews it every night with the token of the night before", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    await nextNight();
    await nextNight();

    expect(refreshedWith).toEqual([1, 2, 3].map((n) => `refresh-secret-ada-account-${String(n)}`));
    expect((await card())?.status).toBe("ok");
  });

  it("is signed out once Epic refuses it, until the person signs in again", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    const before = row();
    current.clear();
    await nextNight();

    expect(await card()).toMatchObject({ status: "signed_out", signInDisabled: false });
    expect(row().credentials).toBeNull();
    const asked = refreshedWith.length;
    await nextNight();
    expect(refreshedWith).toHaveLength(asked);
    const sync = await server.request("/api/connections/sync", { body: { id: before.id }, cookie });
    expect(sync.status).toBe(409);

    expect((await signIn(ADA_AGAIN)).status).toBe(200);
    await runJobs();
    expect(await card()).toMatchObject({ id: before.id, status: "ok" });
    expect(row().createdAt).toEqual(before.createdAt);
  });

  it("is signed out when the stored sign-in can't be read", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    server.db
      .update(connection)
      .set({ credentials: "AAAA".repeat(20) })
      .run();
    await nextNight();

    expect((await card())?.status).toBe("signed_out");
  });

  it("says so when Epic turned off this way of signing in", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    trouble = () => refuse(DISABLED);
    await nextNight();

    expect(await card()).toMatchObject({ status: "signed_out", signInDisabled: true });
  });

  it.each([
    ["Epic is down", () => new Response("", { status: 503 })],
    ["the network is down", () => Promise.reject(new Error("no route"))],
  ])("keeps the sign-in while %s", async (_, answer) => {
    await signIn(ADA_CODE);
    await runJobs();
    const stored = row().credentials;
    trouble = answer;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await nextNight();
    log.mockRestore();

    expect((await card())?.status).toBe("unavailable");
    expect(row().credentials).toBe(stored);

    trouble = undefined;
    await nextNight();
    expect((await card())?.status).toBe("ok");
  });

  it("refuses another account while one is connected, and takes it after a disconnect", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    current.clear();
    await nextNight();

    expect(await signInCode(BO_CODE)).toEqual({
      status: 409,
      code: "OTHER_ACCOUNT",
      data: { name: "MossyFern" },
    });
    expect(row()).toMatchObject({ externalId: "ada-account", credentials: null });

    usedCodes.clear();
    await disconnect();
    expect((await signIn(BO_CODE)).status).toBe(200);
    expect((await card())?.displayName).toBe("MossyFern");
  });

  it("forgets the sign-in on a disconnect, even one made while Epic answers", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    duringRenewal = async () => {
      duringRenewal = undefined;
      await disconnect();
    };
    await nextNight();

    expect(refreshedWith).toHaveLength(2);
    expect(row()).toMatchObject({ status: "disconnected", credentials: null });
  });

  it("isn't signed out by a refusal of the sign-in before the newest", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    duringRenewal = async () => {
      duringRenewal = undefined;
      await signIn(ADA_AGAIN);
      // Only the renewal under way is refused: it went out with the earlier sign-in.
      trouble = () => {
        trouble = undefined;
        return refuse(INVALID_TOKEN);
      };
    };
    await nextNight();

    expect((await card())?.status).toBe("ok");
  });
});

describe("the secrets of an Epic sign-in", () => {
  it("stay out of the log, the answers, the exports and the stored errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answers: string[] = [];
    const keep = async (response: Response | Promise<Response>) => {
      answers.push(await (await response).text());
    };
    await keep(signIn(page(ADA_CODE)));
    await keep(signIn(page(ADA_CODE)));
    await runJobs();
    const sealed = row().credentials ?? "";
    await keep(server.request("/api/connections", { cookie }));
    await keep(server.request("/api/data/export.json", { cookie }));
    // An error that quotes the request, as some network errors do.
    trouble = () => Promise.reject(new Error(`fetch failed: ${refreshedWith.at(-1) ?? ""}`));
    await nextNight();
    trouble = undefined;
    current.clear();
    await nextNight();
    await keep(server.request("/api/connections", { cookie }));
    await keep(server.request("/api/admin/jobs", { cookie }));

    const texts = [
      ...answers,
      ...log.mock.calls.map((args) => args.map(String).join(" ")),
      JSON.stringify(server.db.select().from(job).all()),
      JSON.stringify(rows().map((stored) => ({ ...stored, credentials: undefined }))),
    ].join("\n");
    log.mockRestore();
    expect(sealed).not.toBe("");
    for (const secret of [ADA_CODE, "refresh-secret", "access-secret", sealed]) {
      expect(texts).not.toContain(secret);
    }
    expect(sealed).not.toContain("refresh-secret");
  });

  it("are cleaned from a failed job's error should one ever quote them", async () => {
    await signIn(ADA_CODE);
    await runJobs();
    const token = current.get("ada-account") ?? "";
    server.jobs.register("library.covers", () => Promise.reject(new Error(`quoted ${token}`)));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.jobs.enqueue("library.covers", { userId: row().userId });
    await server.jobs.runNext();

    const errors = server.db.select({ error: job.lastError }).from(job).all();
    expect(JSON.stringify([errors, log.mock.calls])).toContain("quoted [redacted]");
    expect(JSON.stringify([errors, log.mock.calls])).not.toContain(token);
    log.mockRestore();
  });
});
