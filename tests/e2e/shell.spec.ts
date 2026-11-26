import { expect, type Page, test } from "@playwright/test";
import { E2E_PASSWORD } from "../../playwright.config";

/** Opens the dashboard with the session saved by auth.setup.ts. */
async function signIn(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("sign-in protects the dashboard", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Sign-in failed");
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  });

  test("pages are served with a CSP and render without violations", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const res = await page.goto("/accounts");
    expect(res?.headers()["content-security-policy"]).toContain("script-src 'self'");
    expect(res?.headers()["x-frame-options"]).toBe("DENY");
    await expect(page.getByLabel("Password")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("the password alone is followed by a second step", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("textbox", { name: /^Code/ })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  });
});

test("dashboard shell shows navigation and API status", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText(/^v\d+\.\d+\.\d+$/)).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Sync Profiles" }).click();
  await expect(page).toHaveURL(/\/profiles$/);
  await expect(nav.getByRole("link", { name: "Sync Profiles" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
});

test("setup wizard configures Google and starts the OAuth flow", async ({ page }) => {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Accounts" })
    .click();

  await expect(page.getByTestId("redirect-uri-google")).toHaveText(
    "http://localhost:8788/api/v1/oauth/google/callback",
  );

  const google = page.locator("section", { hasText: "Google Calendar" });
  await google.getByLabel("Client ID").fill("not-a-client-id");
  await google.getByLabel("Client secret").fill("GOCSPX-e2e-secret");
  await google.getByRole("button", { name: "Save" }).click();
  await expect(google.getByRole("alert")).toContainText("expected format");

  await google.getByLabel("Client ID").fill("123-e2e.apps.googleusercontent.com");
  await google.getByRole("button", { name: "Save" }).click();
  const connect = google.getByRole("button", { name: "Connect Google Calendar" });
  await expect(connect).toBeVisible();

  // Stop at Google's consent page; never contact Google from tests.
  let authUrl: URL | undefined;
  await page.route("https://accounts.google.com/**", (route) => {
    authUrl = new URL(route.request().url());
    return route.fulfill({ status: 200, body: "stub" });
  });
  await connect.click();
  await expect
    .poll(() => authUrl?.searchParams.get("client_id"))
    .toBe("123-e2e.apps.googleusercontent.com");
  expect(authUrl!.searchParams.get("redirect_uri")).toBe(
    "http://localhost:8788/api/v1/oauth/google/callback",
  );
  expect(authUrl!.searchParams.get("code_challenge_method")).toBe("S256");
});

test("privacy policy and terms are public", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy policy");
  await expect(page.getByText("Limited Use requirements")).toBeVisible();
  await page.goto("/terms");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Terms of use");
  await expect(page.getByLabel("Password")).toHaveCount(0);
});

test("time zone can be chosen in Settings", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText("Set your time zone before starting a sync")).toBeVisible();
  await page.getByRole("button", { name: "Open Settings" }).click();
  await page.getByLabel("Time zone").selectOption("Europe/Rome");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page.getByText("Set your time zone before starting a sync")).toHaveCount(0);
});
