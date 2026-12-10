import { authLink, instanceSetting, session, user } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { cookieFrom, createTestServer, TEST_URL } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";
import { hashToken } from "../auth/links.js";

let server: TestServer;
let adminCookie: string;

const outside = vi.fn<typeof fetch>();

beforeEach(async () => {
  outside.mockReset();
  outside.mockResolvedValue(new Response("{}"));
  server = createTestServer({ fetch: outside });
  ({ cookie: adminCookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

const state = async (cookie?: string) => {
  const response = await server.request("/api/auth/state", cookie ? { cookie } : {});
  return (await response.json()) as { setup: string; user: { role: string } | null };
};
const admin = (path: string, body?: unknown, cookie = adminCookie) =>
  server.request(`/api/admin/${path}`, { method: "POST", cookie, body: body ?? {} });
const list = async <T>(path: string, cookie = adminCookie) =>
  (await (await server.request(`/api/admin/${path}`, { cookie })).json()) as T;
const tokenOf = (url: string) => url.split("/").at(-1) ?? "";
const newInvite = async () => {
  const response = await server.request("/api/admin/invites", {
    method: "POST",
    cookie: adminCookie,
  });
  return (await response.json()) as { url: string; expiresAt: string };
};
const accept = (token: string, person = {}) =>
  server.request("/api/auth/accept-invite", {
    body: { name: "Cy", email: "cy@example.com", password: "yet another one", ...person, token },
  });
const code = async (response: Response) => ((await response.json()) as { code: string }).code;

const IGDB = { clientId: "client-id-value", clientSecret: "client-secret-value" };
const STEAM = { apiKey: "steam-key-value" };

describe("setup steps", () => {
  it("stays on the key steps until finished, then stops asking", async () => {
    expect((await state(adminCookie)).setup).toBe("keys");

    const response = await admin("finish-setup");

    expect(response.status).toBe(200);
    expect((await state(adminCookie)).setup).toBe("done");
  });

  it("has no steps left when every key is in the environment", async () => {
    const withEnvironment = createTestServer({
      environmentKeys: { igdbClientId: "a", igdbClientSecret: "b", steamApiKey: "c" },
    });
    const { cookie } = await withEnvironment.createFirstAdmin();

    const body = (await (await withEnvironment.request("/api/auth/state", { cookie })).json()) as {
      setup: string;
    };

    expect(body.setup).toBe("done");
    withEnvironment.close();
  });

  it("stays finished after a key leaves the environment", async () => {
    const options = {
      db: server.db,
      appSecret: "s".repeat(40),
      appUrl: TEST_URL,
      dataDir: server.dir,
    };
    const env = { igdbClientId: "a", igdbClientSecret: "b", steamApiKey: "c" };
    const before = createApp({ ...options, environmentKeys: env });
    await before.request(`${TEST_URL}/api/auth/state`);

    const after = createApp(options);
    const response = await after.request(`${TEST_URL}/api/auth/state`);

    expect(await response.json()).toMatchObject({ setup: "done" });
  });

  it("leaves finishing to admins", async () => {
    const { cookie } = await server.createMember(adminCookie);

    expect((await admin("finish-setup", {}, cookie)).status).toBe(403);
  });
});

describe("API keys", () => {
  it("reports what is set and where", async () => {
    const mixed = createTestServer({ environmentKeys: { steamApiKey: "from-env" } });
    const { cookie } = await mixed.createFirstAdmin();

    const response = await mixed.request("/api/admin/keys", { cookie });

    expect(await response.json()).toEqual({
      igdb: "missing",
      steam: "environment",
      psn: "missing",
      psnToken: null,
      xbox: {
        state: "none",
        userCode: null,
        verificationUri: null,
        expiresAt: null,
        gamertag: null,
        signedInAt: null,
        problem: null,
      },
    });
    mixed.close();
  });

  it("counts half of the IGDB pair in the environment as missing", async () => {
    const half = createTestServer({ environmentKeys: { igdbClientId: "only-this" } });
    const { cookie } = await half.createFirstAdmin();

    const response = await half.request("/api/admin/keys", { cookie });

    expect(await response.json()).toMatchObject({ igdb: "missing" });
    half.close();
  });

  it("saves a key the service accepts", async () => {
    const response = await admin("keys/igdb", IGDB);

    expect(await response.json()).toEqual({ verified: true });
    expect(await list("keys")).toMatchObject({ igdb: "stored" });
  });

  it("sends the Twitch secret in the body, not the address", async () => {
    await admin("keys/igdb", IGDB);

    const [url, init] = outside.mock.calls[0] ?? [];
    expect(url).toBe("https://id.twitch.tv/oauth2/token");
    expect(init?.body).toBeInstanceOf(URLSearchParams);
    expect((init?.body as URLSearchParams).get("client_secret")).toBe(IGDB.clientSecret);
  });

  it.each([400, 403])("refuses IGDB keys Twitch answers with %i to", async (status) => {
    outside.mockResolvedValue(new Response("{}", { status }));

    const response = await admin("keys/igdb", IGDB);

    expect(response.status).toBe(400);
    expect(await code(response)).toBe("INVALID_KEY");
    expect(await list("keys")).toMatchObject({ igdb: "missing" });
  });

  it.each([401, 403])("refuses a Steam key answered with %i", async (status) => {
    outside.mockResolvedValue(new Response("{}", { status }));

    const response = await admin("keys/steam", STEAM);

    expect(await code(response)).toBe("INVALID_KEY");
    expect(await list("keys")).toMatchObject({ steam: "missing" });
  });

  it("saves a key it could not check when the service is down", async () => {
    outside.mockRejectedValue(new Error("connect ECONNREFUSED"));

    const response = await admin("keys/steam", STEAM);

    expect(await response.json()).toEqual({ verified: false });
    expect(await list("keys")).toMatchObject({ steam: "stored" });
  });

  it("does not take a server error for a wrong key", async () => {
    outside.mockResolvedValue(new Response("", { status: 503 }));

    const response = await admin("keys/steam", STEAM);

    expect(await response.json()).toEqual({ verified: false });
  });

  it("gives up on a service that never answers after 5 seconds", async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => realTimeout(10));
    outside.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );

    const response = await admin("keys/steam", STEAM);

    expect(timeout).toHaveBeenCalledWith(5000);
    expect(await response.json()).toEqual({ verified: false });
    timeout.mockRestore();
  });

  it("keeps secrets out of the database, responses and logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const saved = await admin("keys/igdb", IGDB);
    await admin("keys/steam", STEAM);
    const listed = await server.request("/api/admin/keys", { cookie: adminCookie });

    const rows = JSON.stringify(server.db.select().from(instanceSetting).all());
    const output = JSON.stringify([log.mock.calls, logged.mock.calls]);
    const texts = [rows, output, await saved.text(), await listed.text()].join();
    expect(rows).toContain("igdb_client_secret");
    expect(texts).not.toContain(IGDB.clientSecret);
    expect(texts).not.toContain(IGDB.clientId);
    expect(texts).not.toContain(STEAM.apiKey);
    log.mockRestore();
    logged.mockRestore();
  });

  it("reports a key it can no longer read and keeps working", async () => {
    await admin("keys/steam", STEAM);
    // The same database under another APP_SECRET, which also signs everyone out.
    const rotated = createApp({
      db: server.db,
      appSecret: "x".repeat(40),
      appUrl: TEST_URL,
      dataDir: server.dir,
    });
    const signIn = await rotated.request(`${TEST_URL}/api/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: server.admin.email, password: server.admin.password }),
    });

    const response = await rotated.request(`${TEST_URL}/api/admin/keys`, {
      headers: { cookie: cookieFrom(signIn) },
    });

    expect(await response.json()).toMatchObject({ steam: "undecryptable" });
  });

  it("removes a stored key", async () => {
    await admin("keys/steam", STEAM);

    await admin("keys/delete", { provider: "steam" });

    expect(await list("keys")).toMatchObject({ steam: "missing" });
  });

  it("will not touch a key from the environment", async () => {
    const fixed = createTestServer({ environmentKeys: { steamApiKey: "from-env" } });
    const { cookie } = await fixed.createFirstAdmin();

    const saved = await fixed.request("/api/admin/keys/steam", { cookie, body: STEAM });
    const removed = await fixed.request("/api/admin/keys/delete", {
      cookie,
      body: { provider: "steam" },
    });

    expect(saved.status).toBe(409);
    expect(removed.status).toBe(409);
    fixed.close();
  });
});

describe("invites", () => {
  it("stores only a hash of the token", async () => {
    const { url } = await newInvite();

    const [row] = server.db.select().from(authLink).all();
    expect(row?.tokenHash).toBe(hashToken(tokenOf(url)));
    expect(JSON.stringify(row)).not.toContain(tokenOf(url));
  });

  it("creates a member who is signed in, and works once", async () => {
    const { url } = await newInvite();
    const token = tokenOf(url);

    const response = await accept(token);
    const cookie = cookieFrom(response);

    expect(await response.json()).toMatchObject({ role: "member" });
    expect((await state(cookie)).user?.role).toBe("member");
    expect(await code(await accept(token, { email: "dee@example.com" }))).toBe("INVALID_LINK");
    const preview = await server.request("/api/auth/invite-preview", { body: { token } });
    expect(preview.status).toBe(404);
  });

  it("treats a mangled link as invalid, not as a bad request", async () => {
    const preview = await server.request("/api/auth/invite-preview", {
      body: { token: "x".repeat(500) },
    });

    expect(await code(preview)).toBe("INVALID_LINK");
  });

  it("refuses an expired link", async () => {
    const { url } = await newInvite();
    server.db
      .update(authLink)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .run();

    expect(await code(await accept(tokenOf(url)))).toBe("INVALID_LINK");
  });

  it("refuses a revoked link and drops it from the list", async () => {
    const { url } = await newInvite();
    const { invites } = await list<{ invites: { id: string }[] }>("invites");

    await admin("invites/revoke", { id: invites[0]?.id });

    expect(await code(await accept(tokenOf(url)))).toBe("INVALID_LINK");
    expect(await list("invites")).toEqual({ invites: [] });
  });

  it("keeps the link working when the address is taken", async () => {
    const { url } = await newInvite();
    const token = tokenOf(url);

    const taken = await accept(token, { email: server.admin.email });
    const retried = await accept(token);

    expect(await code(taken)).toBe("EMAIL_TAKEN");
    expect(retried.status).toBe(200);
  });

  it("lets one of two submissions through", async () => {
    const { url } = await newInvite();
    const token = tokenOf(url);

    const results = await Promise.all([accept(token), accept(token, { email: "d@example.com" })]);

    expect(results.map((response) => response.status).sort()).toEqual([200, 404]);
    expect(server.db.select().from(user).all()).toHaveLength(2);
  });
});

describe("password reset", () => {
  const reset = (token: string, password = "a brand new password") =>
    server.request("/api/auth/reset-password", { body: { token, password } });
  const newLink = async (userId: string) => {
    const response = await admin("users/reset-link", { userId });
    return tokenOf(((await response.json()) as { url: string }).url);
  };

  it("sets the password, ends old sessions and signs in", async () => {
    const { id, cookie, person } = await server.createMember(adminCookie);

    const response = await reset(await newLink(id));

    expect(response.status).toBe(200);
    expect((await state(cookie)).user).toBeNull();
    expect((await state(cookieFrom(response))).user).not.toBeNull();
    expect((await server.signIn(person.email, person.password)).response.status).toBe(401);
    expect((await server.signIn(person.email, "a brand new password")).response.status).toBe(200);
  });

  it("replaces the previous link", async () => {
    const { id } = await server.createMember(adminCookie);
    const first = await newLink(id);

    const second = await newLink(id);

    expect(await code(await reset(first))).toBe("INVALID_LINK");
    expect((await reset(second)).status).toBe(200);
  });

  it("works once", async () => {
    const { id } = await server.createMember(adminCookie);
    const token = await newLink(id);

    await reset(token);

    expect(await code(await reset(token))).toBe("INVALID_LINK");
  });

  it("does not accept an invite as a reset link", async () => {
    const { url } = await newInvite();

    expect(await code(await reset(tokenOf(url)))).toBe("INVALID_LINK");
  });
});

describe("managing people", () => {
  const selfId = async () => (await list<{ users: { id: string }[] }>("users")).users[0]?.id;

  it("changes a role on the very next request", async () => {
    const { id, cookie } = await server.createMember(adminCookie);
    expect(await list("users", cookie)).toMatchObject({ code: "FORBIDDEN" });

    await admin("users/role", { userId: id, role: "admin" });
    expect(await list("users", cookie)).toHaveProperty("users");

    await admin("users/role", { userId: id, role: "member" });
    expect(await list("users", cookie)).toMatchObject({ code: "FORBIDDEN" });
  });

  it.each([
    ["users/role", { role: "member" }],
    ["users/delete", {}],
    ["users/reset-link", {}],
  ])("refuses %s on yourself", async (path, body) => {
    const response = await admin(path, { userId: await selfId(), ...body });

    expect(response.status).toBe(403);
  });

  it("deletes a person and their sessions, keeping invites they made", async () => {
    const { id, cookie } = await server.createMember(adminCookie);
    await admin("users/role", { userId: id, role: "admin" });
    await server.request("/api/admin/invites", { method: "POST", cookie });

    await admin("users/delete", { userId: id });

    expect(await list("users", cookie)).toMatchObject({ code: "UNAUTHORIZED" });
    expect(
      server.db
        .select()
        .from(user)
        .all()
        .map((row) => row.id),
    ).not.toContain(id);
    expect(
      server.db
        .select()
        .from(session)
        .all()
        .map((row) => row.userId),
    ).not.toContain(id);
    const invites = await list<{ invites: unknown[] }>("invites");
    expect(invites.invites).toHaveLength(1);
  });

  it.each(["users/role", "users/delete", "users/reset-link"])(
    "answers 404 from %s for someone already gone",
    async (path) => {
      const response = await admin(path, { userId: "gone", role: "admin" });

      expect(response.status).toBe(404);
    },
  );

  it("cannot leave the server without an admin when two admins demote each other", async () => {
    const { id, cookie } = await server.createMember(adminCookie);
    await admin("users/role", { userId: id, role: "admin" });

    await Promise.all([
      admin("users/role", { userId: id, role: "member" }),
      admin("users/role", { userId: await selfId(), role: "member" }, cookie),
    ]);

    const roles = server.db.select({ role: user.role }).from(user).all();
    expect(roles.some(({ role }) => role === "admin")).toBe(true);
  });
});
