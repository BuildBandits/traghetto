import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "../../wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("../../migrations"),
          // Test-only values; real installations set these as Cloudflare secrets.
          ENCRYPTION_KEY: "test-encryption-key-0123456789abcdefghij",
          ADMIN_PASSWORD: "test-admin-password",
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
