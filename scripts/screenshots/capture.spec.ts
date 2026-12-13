import { execSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { PASSWORD, STATE } from "./playwright.config";

// Wrangler and the output paths need the repo root, not the config directory.
const ROOT = resolve(import.meta.dirname, "../..");

// Copied from tests/e2e/auth.setup.ts: importing that config would start its web server too.
function base32(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of text.replace(/=+$/, ""))
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}

function totp(secret: string): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", base32(secret)).update(counter).digest();
  const offset = mac[19]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// path, file name, and the page heading per language (apps/web/src/i18n nav labels).
const PAGES = [
  ["/", "overview", { en: "Overview", it: "Panoramica" }],
  ["/profiles", "profiles", { en: "Sync Profiles", it: "Profili di sincronizzazione" }],
  ["/activity", "activity", { en: "Activity", it: "Attività" }],
  ["/conflicts", "conflicts", { en: "Conflicts", it: "Conflitti" }],
  ["/accounts", "accounts", { en: "Accounts", it: "Account" }],
  ["/settings", "settings", { en: "Settings", it: "Impostazioni" }],
] as const;

test("capture the product tour with fake data", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Set up", exact: true }).click();
  const secret = (await page.locator("code").first().textContent())!.trim();
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("button", { name: "I have saved them" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");

  execSync(
    `pnpm exec wrangler d1 execute DB --local --persist-to ${STATE} --file scripts/screenshots/seed.sql`,
    { stdio: "inherit", cwd: ROOT },
  );

  for (const lang of ["en", "it"] as const) {
    for (const theme of ["light", "dark"] as const) {
      // The app's own storage keys (apps/web/src/strings.ts, theme.ts).
      await page.evaluate(
        ([l, t]) => {
          localStorage.setItem("language", l!);
          localStorage.setItem("theme", t!);
        },
        [lang, theme],
      );
      for (const [path, name, headings] of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(headings[lang]);
        await page.waitForLoadState("networkidle");
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
        await page.screenshot({
          path: `${ROOT}/scripts/screenshots/out/${lang}/${name}-${theme}.png`,
        });
      }
    }
  }
});
