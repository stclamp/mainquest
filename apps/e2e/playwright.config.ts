import process from "node:process";
import { defineConfig, devices } from "@playwright/test";
import { SIGNED_IN } from "./tests/shared.js";

// Runs against a server that is already up, so that CI tests the built image and
// not a development build of it.
export default defineConfig({
  testDir: "tests",
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: "setup.setup.ts", use: { ...devices["Desktop Chrome"] } },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: SIGNED_IN },
    },
    {
      name: "phone",
      dependencies: ["setup"],
      use: { ...devices["Pixel 7"], storageState: SIGNED_IN },
    },
  ],
});
