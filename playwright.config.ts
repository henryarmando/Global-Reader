// Test point 3: the built app in a real browser, against the server with stand-in Connectors.
import { defineConfig, devices } from "@playwright/test";

// Override with E2E_PORT when several e2e runs share a machine.
const port = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Expects the app to be built first (`npm run test:e2e` does that).
    command: `npx tsx e2e/support/start-server.ts`,
    env: { PORT: String(port) },
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
