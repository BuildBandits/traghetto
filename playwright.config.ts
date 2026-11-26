import { defineConfig, devices } from "@playwright/test";

// Runs against `wrangler dev` serving the built SPA and the Worker API, with its own local
// state directory and test-only secrets. Build first: `pnpm build`.
const STATE = ".wrangler/e2e";
export const E2E_PASSWORD = "e2e-admin-password";
/** Signed-in browser state written by auth.setup.ts after the first sign-in. */
export const AUTH_STATE = `${STATE}/auth.json`;
export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:8788" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: AUTH_STATE },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    command:
      // Fresh state on every run: the setup project enrolls the first second factor.
      `node -e "require('fs').rmSync('${STATE}',{recursive:true,force:true})" && ` +
      `pnpm exec wrangler d1 migrations apply DB --local --persist-to ${STATE} && ` +
      `pnpm exec wrangler dev --port 8788 --persist-to ${STATE} ` +
      `--var ENCRYPTION_KEY:e2e-encryption-key-0123456789abcdefghij --var ADMIN_PASSWORD:${E2E_PASSWORD}`,
    url: "http://localhost:8788/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
