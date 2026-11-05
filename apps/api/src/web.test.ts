import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer } from "./test-server.js";
import type { TestServer } from "./test-server.js";

const PAGE = "<!doctype html><title>page</title>";

describe("web app", () => {
  let webDir: string;
  let server: TestServer;

  beforeAll(() => {
    webDir = mkdtempSync(path.join(tmpdir(), "mainquest-web-"));
    mkdirSync(path.join(webDir, "assets"));
    writeFileSync(path.join(webDir, "index.html"), PAGE);
    writeFileSync(path.join(webDir, "favicon.svg"), "<svg/>");
    writeFileSync(path.join(webDir, "assets", "app-abc123.js"), "run();");
    server = createTestServer({ webDir });
  });

  afterAll(() => {
    server.close();
    rmSync(webDir, { recursive: true });
  });

  it("serves the page at the root", async () => {
    const response = await server.request("/");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("answers a screen's address with the page", async () => {
    const response = await server.request("/diary");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("lets browsers keep built assets", async () => {
    const response = await server.request("/assets/app-abc123.js");

    expect(await response.text()).toBe("run();");
    expect(response.headers.get("Cache-Control")).toContain("immutable");
  });

  it("revalidates files outside the assets folder", async () => {
    const response = await server.request("/favicon.svg");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("does not answer a missing asset with the page", async () => {
    const response = await server.request("/assets/gone.js");

    expect(response.status).toBe(404);
  });

  it("leaves unknown API paths as API errors", async () => {
    const response = await server.request("/api/nope");

    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("<title>page</title>");
  });

  it("keeps the health check", async () => {
    const response = await server.request("/healthz");

    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("does not serve files outside the web folder", async () => {
    const response = await server.request("/..%2f..%2fetc%2fpasswd");

    expect(await response.text()).not.toContain("root:");
  });

  it("answers other methods with 404, not the page", async () => {
    const response = await server.request("/diary", { method: "POST" });

    expect(response.status).toBe(404);
  });
});

describe("without a web app", () => {
  it("does not answer page addresses", async () => {
    const server = createTestServer();

    const response = await server.request("/diary");
    server.close();

    expect(response.status).toBe(404);
  });
});
