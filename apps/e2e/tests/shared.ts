import type { Page } from "@playwright/test";

export const ADMIN = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };

/** Where the setup step leaves the session for the tests that need one. */
export const SIGNED_IN = ".auth/signed-in.json";

export const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Collects what the browser refuses to load, which it only reports to the console. */
export function watchPolicyViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  return violations;
}
