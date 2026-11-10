import { job } from "@mainquest/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";
import { createKeyStore } from "../admin/keys.js";

let server: TestServer;
let adminCookie: string;

beforeEach(async () => {
  server = createTestServer();
  ({ cookie: adminCookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

interface Summary {
  queued: number;
  running: number;
  failed: { id: string; type: string; userName: string | null; failedAt: string; error: string }[];
}

const summary = async (cookie = adminCookie) => server.request("/api/admin/jobs", { cookie });
const retry = (id: string, cookie = adminCookie) =>
  server.request("/api/admin/jobs/retry", { cookie, body: { id } });

function failedJob(userId: string | undefined, error: string, finishedAt = new Date()) {
  const id = server.jobs.enqueue("maintenance.cleanup", {}, userId ? { userId } : {});
  server.db
    .update(job)
    .set({ status: "failed", attempts: 5, lastError: error, finishedAt })
    .where(eq(job.id, id))
    .run();
  return id;
}

describe("admin.jobs", () => {
  it("counts waiting jobs and lists recent failures, newest first, with whose they are", async () => {
    const member = await server.createMember(adminCookie);
    server.jobs.enqueue("maintenance.cleanup", {});
    const older = failedJob(undefined, "Disk full", new Date(Date.now() - 60_000));
    const newer = failedJob(member.id, "Steam did not answer");
    failedJob(undefined, "Too old to show", new Date(Date.now() - 8 * 24 * 60 * 60_000));

    const body = (await (await summary()).json()) as Summary;

    expect(body.queued).toBe(1);
    expect(body.running).toBe(0);
    expect(body.failed.map((item) => item.id)).toEqual([newer, older]);
    expect(body.failed[0]).toMatchObject({
      type: "maintenance.cleanup",
      userName: member.person.name,
      error: "Steam did not answer",
    });
    expect(body.failed[1]?.userName).toBeNull();
  });

  it("puts a failed job back in the queue, and refuses one that has not failed", async () => {
    const id = failedJob(undefined, "Disk full");

    expect((await retry(id)).status).toBe(200);
    const body = (await (await summary()).json()) as Summary;
    expect(body.failed).toEqual([]);
    expect(body.queued).toBe(1);

    expect((await retry(id)).status).toBe(409);
    expect((await retry("missing")).status).toBe(409);
  });

  it("is closed to members", async () => {
    const member = await server.createMember(adminCookie);
    const id = failedJob(undefined, "Disk full");

    expect((await summary(member.cookie)).status).toBe(403);
    expect((await retry(id, member.cookie)).status).toBe(403);
    expect((await server.request("/api/admin/jobs")).status).toBe(401);
  });
});

describe("keys in job errors", () => {
  it("keeps stored and environment keys out of the stored error", async () => {
    const stored = "stored-steam-key-0123456789";
    const fromEnvironment = "environment-igdb-secret-0123456789";
    const withKeys = createTestServer({
      environmentKeys: { igdbClientId: "igdb-id-value", igdbClientSecret: fromEnvironment },
    });
    try {
      // Saved the way the admin screen saves it, encrypted in the database.
      withKeys.jobs.register("maintenance.cleanup", () =>
        Promise.reject(new Error(`Refused ${stored} and ${fromEnvironment}`)),
      );
      const keyStore = createKeyStore({
        db: withKeys.db,
        appSecret: "test-secret-test-secret-test-secret",
        environment: {},
      });
      keyStore.saveSteam(stored);
      const id = withKeys.jobs.enqueue("maintenance.cleanup", {}, { maxAttempts: 1 });

      await withKeys.jobs.runNext();

      const error = withKeys.db.select().from(job).where(eq(job.id, id)).get()?.lastError;
      expect(error).toBe("Refused [redacted] and [redacted]");
    } finally {
      withKeys.close();
    }
  });
});
