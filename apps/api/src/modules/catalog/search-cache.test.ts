import { describe, expect, it } from "vitest";
import { createSearchCache } from "./search-cache.js";

describe("search cache", () => {
  it("drops the coldest search past 500", () => {
    const cache = createSearchCache();
    for (let index = 0; index < 500; index += 1) cache.set(`query ${String(index)}`, []);
    cache.get("query 0");

    cache.set("one more", []);

    expect(cache.get("query 0")).toEqual([]);
    expect(cache.get("query 1")).toBeUndefined();
  });
});
