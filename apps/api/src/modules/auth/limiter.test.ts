import { describe, expect, it } from "vitest";
import { createSignInLimiter } from "./limiter.js";

function setup() {
  let time = 1_000_000;
  const limiter = createSignInLimiter(() => time);
  return {
    limiter,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("per address", () => {
  it("refuses the 11th attempt and says how long to wait", () => {
    const { limiter } = setup();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(limiter.begin("a@b.c")).toBe(0);
    }

    expect(limiter.begin("a@b.c")).toBe(900);
  });

  it("lets attempts on another address through", () => {
    const { limiter } = setup();
    for (let attempt = 0; attempt < 11; attempt += 1) limiter.begin("a@b.c");

    expect(limiter.begin("d@e.f")).toBe(0);
  });

  it("frees the address once the window passes", () => {
    const { limiter, advance } = setup();
    for (let attempt = 0; attempt < 10; attempt += 1) limiter.begin("a@b.c");

    advance(15 * 60_000 - 1000);
    expect(limiter.begin("a@b.c")).toBe(1);

    advance(1000);
    expect(limiter.begin("a@b.c")).toBe(0);
  });

  it("starts over after a successful attempt", () => {
    const { limiter } = setup();
    for (let attempt = 0; attempt < 10; attempt += 1) limiter.begin("a@b.c");

    limiter.succeed("a@b.c");

    expect(limiter.begin("a@b.c")).toBe(0);
  });
});

describe("across the server", () => {
  it("refuses the 61st attempt in a minute, on different addresses too", () => {
    const { limiter, advance } = setup();
    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect(limiter.begin(`${String(attempt)}@b.c`)).toBe(0);
    }

    expect(limiter.begin("late@b.c")).toBe(60);

    advance(60_000);
    expect(limiter.begin("late@b.c")).toBe(0);
  });
});
