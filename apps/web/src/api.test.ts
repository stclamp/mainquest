import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./api.js";

const at = "2026-01-01T00:00:00.000Z";

describe("createApiClient", () => {
  it("calls the contract route and returns its output", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ message: "hi", at })),
    );
    const client = createApiClient({ url: "http://localhost/api", fetch });

    await expect(client.system.ping({ message: "hi" })).resolves.toEqual({ message: "hi", at });

    const request = fetch.mock.calls[0]?.[0] as Request;
    expect(request.method).toBe("GET");
    expect(request.url).toBe("http://localhost/api/system/ping?message=hi");
  });

  it("lets a request outlive the page when asked to", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ message: "hi", at })),
    );
    const client = createApiClient({ url: "http://localhost/api", fetch });

    await client.system.ping({ message: "hi" }, { context: { keepalive: true } });
    await client.system.ping({ message: "hi" });

    expect(fetch.mock.calls[0]?.[1]?.keepalive).toBe(true);
    expect(fetch.mock.calls[1]?.[1]?.keepalive).toBeUndefined();
  });

  it("takes its types from the contract", () => {
    const client = createApiClient({ url: "http://localhost/api", fetch: vi.fn() });

    const typedCalls = async () => {
      const result = await client.system.ping({ message: "hi" });
      // @ts-expect-error the output has no such field
      expect(result.missing).toBeUndefined();
      // @ts-expect-error the input requires a string message
      await client.system.ping({ message: 1 });
      // @ts-expect-error the method is not in the contract
      expect(client.system.missing).toBeUndefined();
    };

    expect(typedCalls).toBeTypeOf("function");
  });
});
