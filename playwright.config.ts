import { defineConfig, devices } from "@playwright/test";

// Runs against `wrangler dev` serving the built SPA and the Worker API.
// Build first: `pnpm build && pnpm db:migrate:local`.
export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:8788" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm exec wrangler dev --port 8788",
    url: "http://localhost:8788/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
