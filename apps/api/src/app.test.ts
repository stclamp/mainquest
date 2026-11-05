import { contract } from "@mainquest/contracts";
import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer } from "./test-server.js";
import type { TestServer } from "./test-server.js";

let server: TestServer;
let cookie: string;

beforeEach(async () => {
  server = createTestServer();
  ({ cookie } = await server.createFirstAdmin());
});

afterEach(() => {
  server.close();
});

function get(path: string): Promise<Response> {
  return server.request(path, { cookie });
}

describe("GET /healthz", () => {
  it("reports that the process is up", async () => {
    const response = await get("/healthz");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });
});

describe("system.ping", () => {
  it("echoes the message with a UTC timestamp", async () => {
    const response = await get("/api/system/ping?message=hi");

    expect(response.status).toBe(200);
    const body = (await response.json()) as { message: string; at: string };
    expect(body.message).toBe("hi");
    expect(new Date(body.at).toISOString()).toBe(body.at);
  });

  it.each([
    ["a missing message", "/api/system/ping"],
    ["an empty message", "/api/system/ping?message="],
    ["a message over 100 characters", `/api/system/ping?message=${"a".repeat(101)}`],
  ])("rejects %s", async (_name, path) => {
    const response = await get(path);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("accepts a message of exactly 100 characters", async () => {
    const response = await get(`/api/system/ping?message=${"a".repeat(100)}`);

    expect(response.status).toBe(200);
  });

  it("works through the typed client", async () => {
    const link = new OpenAPILink(contract, {
      url: "http://localhost/api",
      headers: { cookie },
      fetch: (request) => Promise.resolve(server.app.fetch(request)),
    });
    const client: JsonifiedClient<ContractRouterClient<typeof contract>> = createORPCClient(link);

    await expect(client.system.ping({ message: "hi" })).resolves.toMatchObject({ message: "hi" });
  });
});

describe("unknown API paths", () => {
  it("responds with 404", async () => {
    const response = await get("/api/nope");

    expect(response.status).toBe(404);
  });
});

describe("GET /api/openapi.json", () => {
  it("describes the contract", async () => {
    const response = await get("/api/openapi.json");

    expect(response.status).toBe(200);
    const document = (await response.json()) as {
      openapi: string;
      paths: Record<string, { get: unknown }>;
    };
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(document.paths["/system/ping"]?.get).toMatchObject({
      parameters: [
        {
          name: "message",
          in: "query",
          required: true,
          schema: { type: "string", minLength: 1, maxLength: 100 },
        },
      ],
      responses: {
        200: {
          content: {
            "application/json": {
              schema: {
                properties: {
                  message: { type: "string" },
                  at: { type: "string", format: "date-time" },
                },
                required: ["message", "at"],
              },
            },
          },
        },
      },
    });
  });
});
