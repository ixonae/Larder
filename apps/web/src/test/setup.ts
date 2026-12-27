import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { server } from "./msw.ts";

/** Tests can override `matches` per case. */
export const mediaQuery = {
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};
Object.defineProperty(window, "matchMedia", { value: () => mediaQuery, writable: true });
// The router restores scroll on navigation; jsdom does not implement it.
window.scrollTo = (): void => {};
// The combobox (cmdk in a Radix popover) scrolls the active option into view and measures its trigger.
Element.prototype.scrollIntoView ??= vi.fn();
globalThis.ResizeObserver ??= class {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
};

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  document.documentElement.className = "";
  mediaQuery.matches = false;
  vi.restoreAllMocks();
});
afterAll(() => server.close());
