import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initDatabase } from "@mainquest/db";
import type { Hono } from "hono";
import { createApp } from "./app.js";
import type { AppOptions } from "./app.js";

export const TEST_URL = "http://mainquest.test";

const ADMIN = { name: "Ada", email: "ada@example.com", password: "correct horse" };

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
  const app: Hono = createApp({
    db,
    appSecret: "test-secret-test-secret-test-secret",
    appUrl: TEST_URL,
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
    db,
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
    close() {
      db.$client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type TestServer = ReturnType<typeof createTestServer>;
