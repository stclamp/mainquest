import { describe, expect, it } from "vitest";
import { parseDataDir, parsePort, parseWebDir } from "./config.js";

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
