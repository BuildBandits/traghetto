import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Fake-data instance for the product site's screenshots. Build first: `pnpm build`.
// Placeholder OAuth clients make Accounts show both providers as configured; no provider is called.
export const STATE = ".wrangler/screenshots";
export const PASSWORD = "screenshots-admin-password";
const vars = {
  ENCRYPTION_KEY: "screenshots-encryption-key-0123456789abcdef",
  ADMIN_PASSWORD: PASSWORD,
  MICROSOFT_CLIENT_ID: "00000000-0000-0000-0000-000000000000",
  MICROSOFT_CLIENT_SECRET: "placeholder-secret-value",
  GOOGLE_CLIENT_ID: "000000000000-placeholder.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "placeholder-secret-value",
};
export default defineConfig({
  testDir: ".",
  testMatch: /capture\.spec\.ts/,
  workers: 1,
  timeout: 120_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:8790",
    viewport: { width: 1280, height: 800 },
    locale: "en-US",
  },
  webServer: {
    // Playwright would otherwise run the command from this directory.
    cwd: resolve(import.meta.dirname, "../.."),
    command:
      `node -e "require('fs').rmSync('${STATE}',{recursive:true,force:true})" && ` +
      `pnpm exec wrangler d1 migrations apply DB --local --persist-to ${STATE} && ` +
      `pnpm exec wrangler dev --port 8790 --persist-to ${STATE} ` +
      Object.entries(vars)
        .map(([k, v]) => `--var ${k}:${v}`)
        .join(" "),
    url: "http://localhost:8790/api/health",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
