import { defineConfig, devices } from "@playwright/test";

// Runs against `wrangler dev` serving the built SPA and the Worker API, with its own local
// state directory and test-only secrets. Build first: `pnpm build`.
const STATE = ".wrangler/e2e";
export const E2E_PASSWORD = "e2e-admin-password";
export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:8788" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command:
      `pnpm exec wrangler d1 migrations apply DB --local --persist-to ${STATE} && ` +
      `pnpm exec wrangler dev --port 8788 --persist-to ${STATE} ` +
      `--var ENCRYPTION_KEY:e2e-encryption-key-0123456789abcdefghij --var ADMIN_PASSWORD:${E2E_PASSWORD}`,
    url: "http://localhost:8788/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
