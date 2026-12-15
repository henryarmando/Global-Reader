// Test point 3: the built app in a real browser, against the server with stand-in Connectors.
// Each test starts a server of its own (e2e/support/own-server.ts) from the built app,
// so build it first (`npm run test:e2e` does that).
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
