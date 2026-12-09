import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer } from "./test-server.js";
import type { TestServer } from "./test-server.js";

function directives(response: Response): Map<string, string> {
  const policy = response.headers.get("Content-Security-Policy") ?? "";
  return new Map(
    policy.split(";").map((directive) => {
      const [name = "", ...values] = directive.trim().split(" ");
      return [name, values.join(" ")];
    }),
  );
}

describe("security headers", () => {
  let webDir: string;
  let server: TestServer;

  beforeAll(() => {
    webDir = mkdtempSync(path.join(tmpdir(), "mainquest-web-"));
    writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>page</title>");
    writeFileSync(path.join(webDir, "manifest.webmanifest"), '{"name":"MainQuest"}');
    server = createTestServer({ webDir });
  });

  afterAll(() => {
    server.close();
    rmSync(webDir, { recursive: true });
  });

  it("forbids inline scripts and anything from other servers on the page", async () => {
    const response = await server.request("/");

    expect(response.headers.get("Content-Type")).toContain("text/html");
    const policy = directives(response);
    expect(policy.get("default-src")).toBe("'none'");
    expect(policy.get("script-src")).toBe("'self'");
    expect(policy.get("style-src")).toBe("'self'");
    expect(policy.get("img-src")).toBe("'self'");
    expect(policy.get("connect-src")).toBe("'self'");
    expect(policy.get("manifest-src")).toBe("'self'");
    expect(policy.get("frame-ancestors")).toBe("'none'");
    expect(policy.get("base-uri")).toBe("'none'");
    expect(response.headers.get("Content-Security-Policy")).not.toContain("unsafe");
  });

  it("hands out the manifest that lets a phone install the app", async () => {
    const response = await server.request("/manifest.webmanifest");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/manifest+json");
  });

  it("covers a screen's address, API answers and missing addresses", async () => {
    for (const target of ["/diary", "/healthz", "/api/system/ping?message=hi", "/api/nothing"]) {
      const response = await server.request(target);

      expect(directives(response).get("default-src"), target).toBe("'none'");
      expect(response.headers.get("X-Content-Type-Options"), target).toBe("nosniff");
    }
  });

  it("keeps the page out of frames and the address away from other sites", async () => {
    const response = await server.request("/");

    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(response.headers.get("Permissions-Policy")).toContain("camera=()");
  });

  it("leaves out the headers that only work on https", async () => {
    const response = await server.request("/");

    expect(response.headers.has("Strict-Transport-Security")).toBe(false);
    expect(response.headers.has("Cross-Origin-Opener-Policy")).toBe(false);
    expect(response.headers.has("Origin-Agent-Cluster")).toBe(false);
  });

  it("adds them when the server is reached over https, without claiming subdomains", async () => {
    const secure = createTestServer({ appUrl: "https://games.example.com" });

    const response = await secure.request("/healthz");

    expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=15552000");
    expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(response.headers.get("Origin-Agent-Cluster")).toBe("?1");
    secure.close();
  });
});
