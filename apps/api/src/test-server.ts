import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initDatabase } from "@mainquest/db";
import type { Hono } from "hono";
import { createServer } from "./app.js";
import type { AppOptions } from "./app.js";
import type { Jobs } from "./modules/jobs/index.js";

export const TEST_URL = "http://mainquest.test";

const ADMIN = { name: "Ada", email: "ada@example.com", password: "correct horse" };

const MEMBER = { name: "Bo", email: "bo@example.com", password: "another password" };

interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
}

/** Turns the Set-Cookie headers of a response into a Cookie header for the next request. */
export function cookieFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

export function createTestServer(options: Partial<AppOptions> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "mainquest-api-"));
  const db = initDatabase(dir);
  const { app, jobs }: { app: Hono; jobs: Jobs } = createServer({
    db,
    appSecret: "test-secret-test-secret-test-secret",
    appUrl: TEST_URL,
    dataDir: dir,
    ...options,
  });

  async function request(
    target: string,
    { method, body, cookie, headers = {} }: RequestOptions = {},
  ): Promise<Response> {
    return app.request(`${TEST_URL}${target}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(cookie === undefined ? {} : { cookie }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  return {
    app,
    jobs,
    db,
    dir,
    request,
    admin: ADMIN,
    async createFirstAdmin() {
      const response = await request("/api/auth/first-admin", { body: ADMIN });
      return { response, cookie: cookieFrom(response) };
    },
    async signIn(email: string, password: string, headers?: Record<string, string>) {
      const response = await request("/api/auth/sign-in", {
        body: { email, password },
        ...(headers ? { headers } : {}),
      });
      return { response, cookie: cookieFrom(response) };
    },
    /** A second person, made the way real ones are. */
    async createMember(adminCookie: string, person = MEMBER) {
      const invite = await request("/api/admin/invites", { method: "POST", cookie: adminCookie });
      const { url } = (await invite.json()) as { url: string };
      const token = url.split("/").at(-1);
      const response = await request("/api/auth/accept-invite", { body: { ...person, token } });
      const body = (await response.json()) as { id: string };
      return { id: body.id, cookie: cookieFrom(response), person };
    },
    close() {
      db.$client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type TestServer = ReturnType<typeof createTestServer>;
