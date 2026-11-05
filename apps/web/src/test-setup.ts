import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// The router restores scroll on every navigation; jsdom has no layout to scroll.
window.scrollTo = vi.fn();

afterEach(cleanup);
