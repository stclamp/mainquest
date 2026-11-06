import { describe, expect, it } from "vitest";
import {
  parseAppSecret,
  parseAppUrl,
  parseDataDir,
  parseEnvironmentKeys,
  parsePort,
  parseWebDir,
} from "./config.js";

describe("parsePort", () => {
  it("defaults to 3000", () => {
    expect(parsePort(undefined)).toBe(3000);
    expect(parsePort("")).toBe(3000);
  });

  it("uses the given port", () => {
    expect(parsePort("8080")).toBe(8080);
  });

  it.each(["abc", "0", "65536", "80.5", "0x1F90", "1e3", " 80 "])("rejects %s", (value) => {
    expect(() => parsePort(value)).toThrow("PORT must be");
  });
});

describe("parseDataDir", () => {
  it("defaults to /data", () => {
    expect(parseDataDir(undefined)).toBe("/data");
    expect(parseDataDir("")).toBe("/data");
  });

  it("uses the given folder", () => {
    expect(parseDataDir("./local")).toBe("./local");
  });
});

describe("parseWebDir", () => {
  it("is off by default", () => {
    expect(parseWebDir(undefined)).toBeUndefined();
    expect(parseWebDir("")).toBeUndefined();
  });

  it("uses the given folder", () => {
    expect(parseWebDir("/app/web")).toBe("/app/web");
  });
});

describe("parseAppSecret", () => {
  it.each([undefined, "", "change-me", "a".repeat(31)])("rejects %s", (value) => {
    expect(() => parseAppSecret(value)).toThrow("openssl rand -hex 32");
  });

  it("takes 32 characters", () => {
    expect(parseAppSecret("a".repeat(32))).toBe("a".repeat(32));
  });
});

describe("parseAppUrl", () => {
  it.each([undefined, ""])("requires a value, not %s", (value) => {
    expect(() => parseAppUrl(value)).toThrow("APP_URL must be the full address");
  });

  it.each(["games.example.com", "ftp://games.example.com", "https://example.com/games"])(
    "rejects %s",
    (value) => {
      expect(() => parseAppUrl(value)).toThrow("APP_URL must be an http or https address");
    },
  );

  it.each([
    ["https://games.example.com/", "https://games.example.com"],
    ["http://192.168.1.10:3000", "http://192.168.1.10:3000"],
  ])("keeps the origin of %s", (value, origin) => {
    expect(parseAppUrl(value)).toBe(origin);
  });
});

describe("parseEnvironmentKeys", () => {
  it("takes the keys that are set", () => {
    expect(parseEnvironmentKeys({ STEAM_API_KEY: "key" })).toEqual({ steamApiKey: "key" });
  });

  it("treats an empty value as unset", () => {
    expect(parseEnvironmentKeys({ IGDB_CLIENT_ID: "", STEAM_API_KEY: "" })).toEqual({});
  });
});
