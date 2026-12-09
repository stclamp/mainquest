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

// Not in jsdom, and tests run at a computer's width unless they say otherwise.
window.matchMedia = vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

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
