import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// The router restores scroll on every navigation; jsdom has no layout to scroll.
window.scrollTo = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

// jsdom has no layout, so nothing can ever be reported as out of view.
window.IntersectionObserver = class {
  observe = vi.fn();
  disconnect = vi.fn();
} as unknown as typeof IntersectionObserver;

afterEach(cleanup);

// Not in jsdom, and nothing here changes size anyway.
globalThis.ResizeObserver = class {
  observe() {
    return undefined;
  }
  unobserve() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
};
