import { session, user } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer, TEST_URL } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

let server: TestServer;

beforeEach(() => {
  server = createTestServer();
});

afterEach(() => {
  server.close();
});

const state = async (cookie?: string) => {
  const response = await server.request("/api/auth/state", cookie ? { cookie } : {});
  return (await response.json()) as { setup: string; user: { email: string } | null };
};

const member = { name: "Bo", email: "bo@example.com", password: "another password" };

describe("first run", () => {
  it("reports an empty server", async () => {
    expect(await state()).toEqual({ setup: "account", user: null });
  });

  it("creates an admin and signs them in", async () => {
    const { response, cookie } = await server.createFirstAdmin();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ email: server.admin.email, role: "admin" });
    expect(await state(cookie)).toMatchObject({
      setup: "keys",
      user: { email: server.admin.email },
    });
  });

  it("creates one person from two submissions at once", async () => {
    const results = await Promise.all([
      server.request("/api/auth/first-admin", { body: server.admin }),
      server.request("/api/auth/first-admin", { body: member }),
    ]);

    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(server.db.select().from(user).all()).toHaveLength(1);
  });

  it("refuses once a user exists", async () => {
    await server.createFirstAdmin();

    const response = await server.request("/api/auth/first-admin", { body: member });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ALREADY_SET_UP" });
  });

  it("lowercases the address", async () => {
    await server.request("/api/auth/first-admin", {
      body: { ...server.admin, email: "  Ada@Example.COM " },
    });

    const { response } = await server.signIn(server.admin.email, server.admin.password);
    expect(response.status).toBe(200);
  });

  it.each([
    ["a long name", { name: "a".repeat(51) }],
    ["a short password", { password: "1234567" }],
    ["a long password", { password: "a".repeat(129) }],
    ["a broken address", { email: "nope" }],
    ["a long address", { email: `${"a".repeat(250)}@b.co` }],
  ])("rejects %s", async (_name, change) => {
    const response = await server.request("/api/auth/first-admin", {
      body: { ...server.admin, ...change },
    });

    expect(response.status).toBe(400);
  });
});

describe("access", () => {
  const openMethods = new Set([
    "get /auth/state",
    "post /auth/sign-in",
    "post /auth/first-admin",
    "post /auth/invite-preview",
    "post /auth/accept-invite",
    "post /auth/reset-preview",
    "post /auth/reset-password",
  ]);

  it("asks for a session on every method but the listed ones", async () => {
    const openapi = await server.request("/api/openapi.json");
    const { paths } = (await openapi.json()) as { paths: Record<string, Record<string, unknown>> };
    const methods = Object.entries(paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => ({ path, method })),
    );
    expect(methods.length).toBeGreaterThan(openMethods.size);

    for (const { path, method } of methods) {
      if (openMethods.has(`${method} ${path}`)) continue;
      const response = await server.request(`/api${path}`, { method: method.toUpperCase() });
      expect(`${method} ${path}: ${String(response.status)}`).toBe(`${method} ${path}: 401`);
    }
  });

  it("keeps the health check and the API description open", async () => {
    expect((await server.request("/healthz")).status).toBe(200);
    expect((await server.request("/api/openapi.json")).status).toBe(200);
  });

  it("gives a member 403 on an admin method", async () => {
    const { cookie: adminCookie } = await server.createFirstAdmin();
    expect((await server.request("/api/admin/users", { cookie: adminCookie })).status).toBe(200);

    server.db.update(user).set({ role: "member" }).run();

    expect((await server.request("/api/admin/users", { cookie: adminCookie })).status).toBe(403);
  });

  it("refuses writes from another origin", async () => {
    const response = await server.request("/api/auth/sign-in", {
      body: { email: "a@b.co", password: "x" },
      headers: { origin: "https://evil.example" },
    });

    expect(response.status).toBe(403);
  });

  it("accepts writes from its own origin and from clients with no origin", async () => {
    await server.createFirstAdmin();
    const { admin } = server;

    const own = await server.signIn(admin.email, admin.password, { origin: TEST_URL });
    const none = await server.signIn(admin.email, admin.password);

    expect(own.response.status).toBe(200);
    expect(none.response.status).toBe(200);
  });
});

describe("signing in", () => {
  beforeEach(async () => {
    await server.createFirstAdmin();
  });

  it("answers the same for a wrong password and an unknown address", async () => {
    const wrong = await server.signIn(server.admin.email, "wrong password");
    const unknown = await server.signIn("nobody@example.com", "wrong password");

    expect(wrong.response.status).toBe(401);
    expect(unknown.response.status).toBe(401);
    expect(await wrong.response.json()).toEqual(await unknown.response.json());
    expect(wrong.cookie).toBe("");
  });

  it("refuses the 11th failure on an address, however it is forwarded", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const { response } = await server.signIn(server.admin.email, "wrong password", {
        "x-forwarded-for": `10.0.0.${String(attempt)}`,
      });
      expect(response.status).toBe(401);
    }

    const { response } = await server.signIn(server.admin.email, server.admin.password, {
      "x-forwarded-for": "10.0.1.1",
    });

    expect(response.status).toBe(429);
    const body = (await response.json()) as { code: string; data: { retryAfterSeconds: number } };
    expect(body.code).toBe("TOO_MANY_ATTEMPTS");
    // Counted from the first attempt, which real password hashes leave seconds behind.
    expect(body.data.retryAfterSeconds).toBeGreaterThan(800);
    expect(body.data.retryAfterSeconds).toBeLessThanOrEqual(900);
  });

  it("limits the same for an address that does not exist", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await server.signIn("nobody@example.com", "wrong password");
    }

    const { response } = await server.signIn("nobody@example.com", "wrong password");

    expect(response.status).toBe(429);
  });

  it("refuses the 61st attempt in a minute on different addresses", async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const { response } = await server.signIn(`${String(attempt)}@example.com`, "wrong");
      expect(response.status).toBe(401);
    }

    const { response } = await server.signIn("late@example.com", "wrong");

    expect(response.status).toBe(429);
    // Sixty real password hashes, which take well over the default limit on a CI runner.
  }, 30_000);
});

describe("the session cookie", () => {
  const setCookie = (response: Response) => response.headers.getSetCookie().join("\n");

  it("is HttpOnly and SameSite=Lax, and not Secure over http", async () => {
    const { response, cookie } = await server.createFirstAdmin();

    expect(setCookie(response)).toMatch(/HttpOnly/i);
    expect(setCookie(response)).toMatch(/SameSite=Lax/i);
    expect(setCookie(response)).not.toMatch(/Secure/i);
    expect(await state(cookie)).toMatchObject({ user: { email: server.admin.email } });
  });

  it("is Secure with the prefix over https", async () => {
    const secure = createTestServer({ appUrl: "https://mainquest.test" });
    const { response } = await secure.createFirstAdmin();
    secure.close();

    expect(setCookie(response)).toMatch(/^__Secure-/);
    expect(setCookie(response)).toMatch(/; Secure/i);
  });

  it("lasts 30 days", async () => {
    await server.createFirstAdmin();
    const [row] = server.db.select().from(session).all();

    const days = ((row?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it("is renewed on use once a day has passed", async () => {
    const { cookie } = await server.createFirstAdmin();
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    server.db
      .update(session)
      .set({ updatedAt: twoDaysAgo, expiresAt: new Date(Date.now() + 28 * 86_400_000) })
      .run();

    const response = await server.request("/api/auth/state", { cookie });

    expect(setCookie(response)).toMatch(/session_token=/);
    const [row] = server.db.select().from(session).all();
    expect(Math.round(((row?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000)).toBe(30);
  });
});

describe("signing out", () => {
  it("removes the session, so the same cookie stops working", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await server.request("/api/auth/sign-out", { cookie, body: {} });

    expect(response.status).toBe(200);
    expect(server.db.select().from(session).all()).toEqual([]);
    expect((await server.request("/api/admin/users", { cookie })).status).toBe(401);
  });
});

describe("other sessions", () => {
  it("ends the other sessions at once and keeps this one", async () => {
    await server.createFirstAdmin();
    const { admin } = server;
    const laptop = await server.signIn(admin.email, admin.password);
    const phone = await server.signIn(admin.email, admin.password);

    const response = await server.request("/api/auth/revoke-other-sessions", {
      cookie: laptop.cookie,
      body: {},
    });

    expect(await response.json()).toEqual({ revoked: 2 });
    expect((await server.request("/api/admin/users", { cookie: phone.cookie })).status).toBe(401);
    expect((await server.request("/api/admin/users", { cookie: laptop.cookie })).status).toBe(200);
  });

  it("does not count a session that already expired", async () => {
    const { cookie } = await server.createFirstAdmin();
    const { admin } = server;
    const { cookie: stale } = await server.signIn(admin.email, admin.password);
    const staleToken = decodeURIComponent(stale.split("=")[1] ?? "").split(".")[0] ?? "";
    server.db.$client
      .prepare("UPDATE session SET expires_at = ? WHERE token = ?")
      .run(Date.now() - 1000, staleToken);

    const response = await server.request("/api/auth/revoke-other-sessions", { cookie, body: {} });

    expect(await response.json()).toEqual({ revoked: 0 });
  });

  it("reports when there were none", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await server.request("/api/auth/revoke-other-sessions", { cookie, body: {} });

    expect(await response.json()).toEqual({ revoked: 0 });
  });
});

describe("the profile", () => {
  it("changes the name", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await server.request("/api/auth/profile", { cookie, body: { name: "Ada L" } });

    expect(await response.json()).toMatchObject({ name: "Ada L" });
  });
});

describe("the interface language", () => {
  const setLanguage = (cookie: string, language: string) =>
    server.request("/api/auth/language", { cookie, body: { language } });

  it("is unset until the person picks one", async () => {
    const { response, cookie } = await server.createFirstAdmin();

    expect(await response.json()).toMatchObject({ language: null });
    expect(await state(cookie)).toMatchObject({ user: { language: null } });
  });

  it("is kept with the account and comes back on the next sign-in", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await setLanguage(cookie, "ru");

    expect(await response.json()).toMatchObject({ email: server.admin.email, language: "ru" });
    const { response: signedIn } = await server.signIn(server.admin.email, server.admin.password);
    expect(await signedIn.json()).toMatchObject({ language: "ru" });
  });

  it("refuses a language the interface has no strings for", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await setLanguage(cookie, "de");

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "BAD_REQUEST" });
    expect(await state(cookie)).toMatchObject({ user: { language: null } });
  });

  it("belongs to one person", async () => {
    const { cookie } = await server.createFirstAdmin();
    const other = await server.createMember(cookie);

    await setLanguage(other.cookie, "ru");

    expect(await state(cookie)).toMatchObject({ user: { language: null } });
    expect(await state(other.cookie)).toMatchObject({ user: { language: "ru" } });
  });

  it("needs a session", async () => {
    const response = await server.request("/api/auth/language", { body: { language: "ru" } });

    expect(response.status).toBe(401);
  });
});

describe("changing the password", () => {
  const changePassword = (cookie: string, currentPassword: string, newPassword: string) =>
    server.request("/api/auth/password", { cookie, body: { currentPassword, newPassword } });

  it("needs the current password", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await changePassword(cookie, "wrong password", "a new password");

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "WRONG_PASSWORD" });
    const { response: oldStillWorks } = await server.signIn(
      server.admin.email,
      server.admin.password,
    );
    expect(oldStillWorks.status).toBe(200);
  });

  it("ends the other sessions and replaces the password", async () => {
    await server.createFirstAdmin();
    const { admin } = server;
    const here = await server.signIn(admin.email, admin.password);
    const elsewhere = await server.signIn(admin.email, admin.password);

    const response = await changePassword(here.cookie, admin.password, "a new password");

    expect(response.status).toBe(200);
    expect((await server.request("/api/admin/users", { cookie: elsewhere.cookie })).status).toBe(
      401,
    );
    expect((await server.request("/api/admin/users", { cookie: here.cookie })).status).toBe(200);
    expect((await server.signIn(admin.email, admin.password)).response.status).toBe(401);
    expect((await server.signIn(admin.email, "a new password")).response.status).toBe(200);
  });
});

describe("changing the email", () => {
  const changeEmail = (cookie: string, newEmail: string, currentPassword: string) =>
    server.request("/api/auth/email", { cookie, body: { newEmail, currentPassword } });

  it("needs the password", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await changeEmail(cookie, "new@example.com", "wrong password");

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "WRONG_PASSWORD" });
  });

  it("changes where the person signs in", async () => {
    const { cookie } = await server.createFirstAdmin();

    const response = await changeEmail(cookie, "New@Example.com", server.admin.password);

    expect(await response.json()).toMatchObject({ email: "new@example.com" });
    const { response: signIn } = await server.signIn("new@example.com", server.admin.password);
    expect(signIn.status).toBe(200);
  });

  it("refuses an address someone else has", async () => {
    const { cookie } = await server.createFirstAdmin();
    server.db.insert(user).values({ id: "other", name: member.name, email: member.email }).run();

    const response = await changeEmail(cookie, member.email, server.admin.password);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "EMAIL_TAKEN" });
  });
});

describe("guessing the current password in settings", () => {
  const changePassword = (cookie: string, currentPassword: string) =>
    server.request("/api/auth/password", {
      cookie,
      body: { currentPassword, newPassword: "a new password" },
    });
  const changeEmail = (cookie: string, currentPassword: string) =>
    server.request("/api/auth/email", {
      cookie,
      body: { newEmail: "new@example.com", currentPassword },
    });

  it("refuses the 6th wrong password across both forms, even the right one", async () => {
    const { cookie } = await server.createFirstAdmin();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await changePassword(cookie, "wrong password")).status).toBe(400);
      if (attempt < 2) expect((await changeEmail(cookie, "wrong password")).status).toBe(400);
    }

    const response = await changeEmail(cookie, server.admin.password);

    expect(response.status).toBe(429);
    const body = (await response.json()) as { code: string; data: { retryAfterSeconds: number } };
    expect(body.code).toBe("TOO_MANY_ATTEMPTS");
    expect(body.data.retryAfterSeconds).toBeGreaterThan(800);
    expect(body.data.retryAfterSeconds).toBeLessThanOrEqual(900);
    expect((await changePassword(cookie, server.admin.password)).status).toBe(429);
  });

  it("counts by person, so a new session does not start over", async () => {
    await server.createFirstAdmin();
    const first = await server.signIn(server.admin.email, server.admin.password);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await changePassword(first.cookie, "wrong password");
    }

    const second = await server.signIn(server.admin.email, server.admin.password);

    expect((await changePassword(second.cookie, server.admin.password)).status).toBe(429);
  });

  it("leaves signing in alone", async () => {
    const { cookie } = await server.createFirstAdmin();
    for (let attempt = 0; attempt < 5; attempt += 1) await changePassword(cookie, "wrong password");

    const { response } = await server.signIn(server.admin.email, server.admin.password);

    expect(response.status).toBe(200);
  });

  it("starts over after the right password", async () => {
    const { cookie } = await server.createFirstAdmin();
    for (let attempt = 0; attempt < 4; attempt += 1) await changeEmail(cookie, "wrong password");

    expect((await changeEmail(cookie, server.admin.password)).status).toBe(200);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await changeEmail(cookie, "wrong password")).status).toBe(400);
    }
  });

  it("starts over after the right password, even when the email is taken", async () => {
    const { cookie } = await server.createFirstAdmin();
    server.db.insert(user).values({ id: "other", name: member.name, email: member.email }).run();
    for (let attempt = 0; attempt < 4; attempt += 1) await changePassword(cookie, "wrong password");

    const taken = await server.request("/api/auth/email", {
      cookie,
      body: { newEmail: member.email, currentPassword: server.admin.password },
    });

    expect(taken.status).toBe(409);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await changePassword(cookie, "wrong password")).status).toBe(400);
    }
  });

  it("starts over after changing the password", async () => {
    const { cookie } = await server.createFirstAdmin();
    for (let attempt = 0; attempt < 4; attempt += 1) await changeEmail(cookie, "wrong password");

    expect((await changePassword(cookie, server.admin.password)).status).toBe(200);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await changeEmail(cookie, "wrong password")).status).toBe(400);
    }
  });
});
