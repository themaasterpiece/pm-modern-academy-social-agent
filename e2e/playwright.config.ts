import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests for the dashboard. They run against a running stack:
 *   E2E_BASE_URL   default http://localhost:8090 (Docker Compose) — use http://localhost:5173 for dev
 *   E2E_EMAIL / E2E_PASSWORD   the administrator login
 * The stack must be in META_MODE=sandbox: the tests connect the built-in fake
 * Facebook/Instagram and publish to it. They never touch real accounts.
 */
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]],
  globalSetup: "./global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8090",
    storageState: "test-results/.auth.json",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});
