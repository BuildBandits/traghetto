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
    // The signed-out home explains what Traghetto is and links the legal pages.
    await expect(page.getByRole("heading", { level: 1 })).toContainText("in sync");
    await expect(page.getByRole("link", { name: "Privacy" })).toBeVisible();
    // A personal installation: stated as such, linked to the project, kept out of search results.
    expect(res?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", "noindex, nofollow");
    const box = page.getByRole("complementary", { name: "A personal installation" });
    await expect(box).toContainText("by invitation only");
    for (const [name, href] of [
      ["Discover Traghetto", "https://traghetto.buildbandits.com/"],
      ["Run your own Traghetto", "https://traghetto.buildbandits.com/docs/self-hosting/"],
      ["Source code on GitHub", "https://github.com/BuildBandits/traghetto"],
    ]) {
      await expect(box.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    const robots = await page.request.get("/robots.txt");
    expect(await robots.text()).toContain("Disallow: /api/");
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
  // The version sits in the mobile header and in the desktop sidebar: one of them shows.
  await expect(page.getByText(/^v\d+\.\d+\.\d+$/).filter({ visible: true })).toBeVisible();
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

test("Italian: short sidebar name, full page title, help in Italian", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("language", "it"));
  await page.goto("/profiles");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator('[href="/profiles"]')).toHaveText("Profili");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profili di sincronizzazione");
  // The sidebar footer is hidden on a phone.
  await expect(page.getByRole("link", { name: "Sito di Traghetto" })).toHaveAttribute(
    "href",
    "https://traghetto.buildbandits.com/it/",
  );
  await expect(page.locator("aside a", { hasText: "Aiuto" })).toHaveAttribute(
    "href",
    "https://traghetto.buildbandits.com/it/docs/",
  );
});

test("setup wizard configures Google and starts the OAuth flow", async ({ page }) => {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Accounts" })
    .click();

  // Guides are closed until asked for, and only one is open.
  await expect(page.getByTestId("redirect-uri-google")).toBeHidden();
  await page.getByRole("button", { name: /^Microsoft 365/ }).click();
  await page.getByText("Not allowed to register applications?").click();
  await expect(page.getByTestId("it-request")).toBeVisible();
  await expect(page.getByTestId("it-request")).toContainText(
    "http://localhost:8788/api/v1/oauth/microsoft/callback",
  );
  await page.getByRole("button", { name: /calendar link/ }).click();
  await expect(page.getByLabel("ICS link")).toBeVisible();
  await expect(page.getByTestId("it-request")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /^Google Calendar/ }).click();
  await expect(page.getByTestId("redirect-uri-google")).toHaveText(
    "http://localhost:8788/api/v1/oauth/google/callback",
  );

  const google = page.getByRole("dialog", { name: "Google Calendar" });
  await google.getByLabel("Client ID").fill("not-a-client-id");
  // A click outside does not close it, and closing it does not lose what was typed.
  await page.mouse.click(5, 5);
  await expect(google).toBeVisible();
  await google.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: /^Google Calendar/ }).click();
  await expect(google.getByLabel("Client ID")).toHaveValue("not-a-client-id");
  await google.getByLabel("Client secret").fill("GOCSPX-e2e-secret");
  await google.getByRole("button", { name: "Save" }).click();
  await expect(google.getByRole("alert")).toContainText("expected format");

  await google.getByLabel("Client ID").fill("123-e2e.apps.googleusercontent.com");
  await google.getByRole("button", { name: "Save" }).click();
  const connect = google.getByRole("button", { name: "Connect Google Calendar" });
  await expect(connect).toBeVisible();
  // The window is only as tall as its content.
  expect((await google.boundingBox())!.height).toBeLessThan(400);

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

test("an unknown address shows the not-found page, a trailing slash does not", async ({ page }) => {
  await page.goto("/nowhere");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  const image = page.getByRole("img", { name: /404/ });
  await expect(image).toBeVisible();
  expect(await image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Back to Traghetto" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/privacy/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy policy");
});

test("privacy policy and terms: chosen language signed in, English signed out", async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("language", "it"));
  const h1 = page.getByRole("heading", { level: 1 });
  const html = page.locator("html");
  for (const [path, it, en] of [
    ["/privacy", "Informativa privacy", "Privacy policy"],
    ["/terms", "Termini di utilizzo", "Terms of use"],
  ] as const) {
    await page.goto(path);
    await expect(h1).toHaveText(it);
    await expect(html).toHaveAttribute("lang", "it");
    // Same browser and saved language, without the session.
    const cookies = await context.cookies();
    await context.clearCookies();
    await page.reload();
    await expect(h1).toHaveText(en);
    await expect(html).toHaveAttribute("lang", "en");
    await context.addCookies(cookies);
  }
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
  // One click for the browser's zone, or Settings for another one.
  await expect(page.getByRole("button", { name: /^Use / })).toBeVisible();
  await page.getByRole("button", { name: "Choose another" }).click();
  // Saved as soon as it changes.
  await page.getByLabel("Time zone").selectOption("Europe/Rome");
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page.getByText("Set your time zone before starting a sync")).toHaveCount(0);
});

test("an invited person joins with a passkey and gets their own dashboard", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByLabel("Their name (optional)").fill("Bob");
  await page.getByRole("button", { name: "Create link" }).click();
  const link = (await page.locator("code").filter({ hasText: "/invite#" }).textContent())!;

  // The invitee: a fresh browser with a virtual platform authenticator.
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const invitee = await guest.newPage();
  const cdp = await guest.newCDPSession(invitee);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  await invitee.goto(link);
  await expect(invitee.getByLabel("Your name")).toHaveValue("Bob");
  await invitee.getByRole("button", { name: "Create passkey and join" }).click();
  await expect(invitee.getByText("Save your recovery codes now")).toBeVisible();
  await invitee.getByRole("button", { name: "I have saved them" }).click();
  await expect(invitee.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await expect(invitee.getByText("Member", { exact: false }).first()).toBeVisible();
  await guest.close();

  await page.reload();
  await expect(page.getByText("Joined", { exact: false })).toHaveCount(2);
});

test("the e-mail report waits for the owner to set up sending", async ({ page }) => {
  await signIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Report" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report");
  await expect(page.getByRole("heading", { name: "E-mail report" })).toBeVisible();
  await expect(page.getByText("E-mail sending is not set up yet.")).toBeVisible();
  // The owner sets up sending on the same page; Cloudflare is not offered without the binding.
  await expect(page.getByRole("heading", { name: "E-mail sending" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Cloudflare Email Service" })).toBeDisabled();
});

test("a saved report calendar whose account was removed can be unchecked", async ({ page }) => {
  // The API is stubbed: a ready channel and an active report whose only calendar has no account.
  const report = {
    status: "active",
    frequency: "daily",
    weekday: null,
    hour: 7,
    language: "en",
    address: "alice@contoso.com",
    calendars: [{ connectionId: "gone", calendarId: "cal-1", name: "Old team" }],
    suspendedReason: null,
    channelReady: true,
    channelConfigured: true,
    lastSentAt: null,
    nextAt: null,
  };
  await page.route("**/api/v1/report", (r) =>
    r.request().method() === "GET" ? r.fulfill({ json: report }) : r.fallback(),
  );
  await page.route("**/api/v1/connections", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/v1/sync-profiles", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/v1/settings", (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { timeZone: "Europe/Rome", activityRetentionDays: 30 } })
      : r.fallback(),
  );
  await signIn(page);
  await page.goto("/report");
  // The owner's "E-mail sending" card shares the page: stay inside the report card.
  const card = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "E-mail report" }) });
  await card.getByRole("button", { name: "Edit" }).click();
  const gone = card.getByRole("checkbox", { name: "Old team (not available)" });
  await expect(gone).toBeChecked();
  // Unchecked, it leaves the list: click, since uncheck() would wait to verify the state.
  await gone.click();
  await expect(gone).toHaveCount(0);
  // With no calendar left the report cannot be saved.
  await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("disconnecting an account names the profiles it deletes, and can be cancelled", async ({
  page,
}) => {
  // The API is stubbed: one account used by one profile. No DELETE is sent.
  const side = (connectionId: string, calendarName: string) => ({
    connectionId,
    provider: connectionId === "ms" ? "microsoft" : "google",
    calendarId: calendarName,
    calendarName,
  });
  await page.route("**/api/v1/connections", (r) =>
    r.fulfill({
      json: [
        {
          id: "ms",
          provider: "microsoft",
          displayName: "Alice",
          email: "alice@contoso.com",
          access: "readwrite",
          status: "active",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    }),
  );
  await page.route("**/api/v1/sync-profiles", (r) =>
    r.fulfill({
      json: [
        {
          id: "p1",
          name: "Work to family",
          source: side("ms", "Work"),
          destination: side("gg", "Family"),
        },
      ],
    }),
  );
  let deleted = false;
  await page.route("**/api/v1/connections/ms", (r) => {
    deleted = r.request().method() === "DELETE";
    return r.fulfill({ status: 204 });
  });
  await signIn(page);
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Disconnect" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("also deletes the sync profile that uses this account");
  await expect(alert).toContainText("Work to family");
  await alert.getByRole("button", { name: "Cancel" }).click();
  await expect(alert).toHaveCount(0);
  expect(deleted).toBe(false);
});

test("ICS: a calendar link is added, replaced and used only as a one-way source", async ({
  page,
}) => {
  const account = (id: string, provider: string, access: string, displayName: string) => ({
    id,
    provider,
    displayName,
    email: provider === "ics" ? null : "alice@contoso.com",
    access,
    status: "active",
    createdAt: "2026-01-01T00:00:00Z",
  });
  const connections = [account("gg", "google", "readwrite", "Alice")];
  const sent: unknown[] = [];
  const calendar = (id: string, provider: string, name: string, canWrite: boolean) => ({
    id,
    provider,
    name,
    isPrimary: true,
    canWrite,
  });
  await page.route("**/api/v1/connections", (r) => r.fulfill({ json: connections }));
  await page.route("**/api/v1/connections/ics", (r) => {
    sent.push(r.request().postDataJSON());
    if (sent.length === 1) {
      return r.fulfill({
        status: 502,
        json: { error: { category: "feed_unavailable", message: "x" } },
      });
    }
    connections.push(account("link", "ics", "read", "Office"));
    return r.fulfill({ status: 201, json: { id: "link", events: 42 } });
  });
  await page.route("**/api/v1/connections/link/ics", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ json: { events: 7 } });
  });
  await page.route("**/api/v1/connections/link/calendars", (r) =>
    r.fulfill({ json: [calendar("link", "ics", "Office", false)] }),
  );
  await page.route("**/api/v1/connections/gg/calendars", (r) =>
    r.fulfill({ json: [calendar("family", "google", "Family", true)] }),
  );
  let profiles: unknown[] = [];
  await page.route("**/api/v1/sync-profiles", (r) => r.fulfill({ json: profiles }));

  await signIn(page);
  await page.goto("/accounts");
  const tile = page.getByRole("button", { name: /^Calendar link/ });
  await expect(tile).toContainText("Not connected");
  await expect(tile).not.toContainText("Add another");
  await page.getByRole("button", { name: /^Microsoft 365/ }).click();
  await page.getByLabel("Application (client) ID").fill("half-typed");
  await page.keyboard.press("Escape");
  await tile.click();
  const card = page.getByRole("dialog", { name: "Calendar link (ICS)" });
  await card.getByText("Where to find the link in Outlook").click();
  await expect(card.getByText("Shared calendars")).toBeVisible();
  const url = "https://calendar.contoso.com/token/calendar.ics";
  await card.getByLabel("Calendar name").fill("Office");
  await card.getByLabel("ICS link").fill(url);
  await card.getByRole("button", { name: "Add calendar" }).click();
  await expect(card.getByRole("alert")).toContainText("No calendar at this link");
  await card.getByRole("button", { name: "Add calendar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "42 events found" })).toBeVisible();
  await expect(card).toBeHidden();
  await expect(tile).toContainText("Connected");
  await expect(tile).toContainText("Add another");
  // The link was added; what was typed in another window is still there.
  await page.getByRole("button", { name: /^Microsoft 365/ }).click();
  await expect(page.getByLabel("Application (client) ID")).toHaveValue("half-typed");
  await page.keyboard.press("Escape");
  await tile.click();
  await expect(card.getByText("You can add more than one link")).toBeVisible();
  await expect(card.getByLabel("ICS link")).toHaveValue("");
  await page.keyboard.press("Escape");

  const row = page.getByRole("listitem").filter({ hasText: "Office" });
  await expect(row.getByRole("group", { name: "Access" })).toHaveCount(0);
  const width = async (name: string) =>
    (await page.getByRole("button", { name, exact: true }).boundingBox())!.width;
  expect(await width("Replace link")).toBe(await width("Show calendars"));
  await row.getByRole("button", { name: "Replace link" }).click();
  await row.getByLabel("ICS link").fill(`${url}?new`);
  await row.getByRole("button", { name: "Save new link" }).click();
  await expect(row.getByRole("status")).toContainText("7 events found");
  expect(sent).toEqual([{ name: "Office", url }, { name: "Office", url }, { url: `${url}?new` }]);

  await page.goto("/profiles");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByLabel("Source account")).toHaveValue("link");
  await expect(page.getByLabel("Source calendar")).toHaveValue("link");
  await expect(page.getByLabel("Destination account").locator("option")).toHaveText([/Google/]);

  profiles = [
    {
      id: "p1",
      name: "Office to family",
      source: { connectionId: "link", provider: "ics", calendarId: "link", calendarName: "Office" },
      destination: {
        connectionId: "gg",
        provider: "google",
        calendarId: "family",
        calendarName: "Family",
      },
      direction: "a_to_b",
      windowPastDays: 15,
      windowFutureDays: 90,
      intervalMinutes: 30,
      options: {
        copyDescription: false,
        copyLocation: false,
        privateEvents: "busy_placeholder",
        privatePlaceholder: "Busy",
        birthdays: "skip",
        skipDeclined: true,
        skipFree: false,
        skipAllDay: false,
        subjectPrefix: "",
        subjectSuffix: "",
        propagateDeletes: true,
        recurrence: "series",
        privateCopiesA: false,
        privateCopiesB: false,
      },
      enabled: true,
      previewedAt: "2026-01-01T00:00:00Z",
      nextRunAt: null,
      lastRunAt: null,
      lastSuccessAt: null,
      health: "paused",
      healthReason: "empty_feed_confirmation",
      typicalSeconds: null,
    },
  ];
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("no events at all");
  await expect(page.getByRole("button", { name: "Delete these copies" })).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByText("Skip meetings I declined")).toBeVisible();
  await expect(page.getByText(/^Two-way/)).toHaveCount(0);
});

test("a new profile needs a source and a writable account of another provider", async ({
  page,
}) => {
  const account = (provider: string, access: string) => ({
    id: provider,
    provider,
    displayName: provider,
    email: null,
    access,
    status: "active",
    createdAt: "2026-01-01T00:00:00Z",
  });
  let connections = [account("ics", "read"), account("google", "read")];
  await page.route("**/api/v1/connections", (r) => r.fulfill({ json: connections }));
  await page.route("**/api/v1/sync-profiles", (r) => r.fulfill({ json: [] }));
  await signIn(page);
  await page.goto("/profiles");
  const create = page.getByRole("button", { name: "New", exact: true });
  await expect(page.getByRole("alert")).toContainText("No connected account allows writing");
  await expect(create).toBeDisabled();

  connections = [account("google", "readwrite")];
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("needs two connected accounts");
  await expect(create).toBeDisabled();

  connections = [account("ics", "read"), account("google", "readwrite")];
  await page.reload();
  await expect(create).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an account whose access expired is reconnected from its own row", async ({ page }) => {
  const account = (id: string, status: string) => ({
    id,
    provider: "microsoft",
    displayName: null,
    email: `${id}@contoso.com`,
    access: "readwrite",
    status,
    createdAt: "2026-01-01T00:00:00Z",
  });
  await page.route("**/api/v1/connections", (r) =>
    r.fulfill({ json: [account("alice", "active"), account("bob", "reauth_required")] }),
  );
  let asked = 0;
  await page.route("**/api/v1/connections/microsoft/authorize", (r) => {
    asked++;
    return r.fulfill({ json: { authorizationUrl: "/accounts?back" } });
  });
  await signIn(page);
  await page.goto("/accounts");
  await expect(page.getByRole("button", { name: /^Microsoft 365/ })).toContainText(
    "Reconnect needed",
  );
  const alice = page.getByRole("listitem").filter({ hasText: "alice@contoso.com" });
  await expect(alice.getByRole("button", { name: "Reconnect" })).toHaveCount(0);
  await page
    .getByRole("listitem")
    .filter({ hasText: "bob@contoso.com" })
    .getByRole("button", { name: "Reconnect" })
    .click();
  await expect(page).toHaveURL(/back/);
  expect(asked).toBe(1);
});

test("the preview goes away once the profile runs", async ({ page }) => {
  let profile = {
    id: "p1",
    name: "Work to family",
    source: { connectionId: "ms", provider: "microsoft", calendarId: "w", calendarName: "Work" },
    destination: {
      connectionId: "gg",
      provider: "google",
      calendarId: "f",
      calendarName: "Family",
    },
    direction: "a_to_b",
    windowPastDays: 15,
    windowFutureDays: 90,
    intervalMinutes: 30,
    options: {},
    enabled: false,
    previewedAt: "2026-01-01T00:00:00Z",
    nextRunAt: null,
    lastRunAt: null as string | null,
    lastSuccessAt: null as string | null,
    health: "paused",
    healthReason: null,
    typicalSeconds: null,
  };
  await page.route("**/api/v1/sync-profiles", (r) => r.fulfill({ json: [profile] }));
  await page.route("**/api/v1/sync-profiles/p1/preview", (r) => {
    // A run the page has not heard of yet ended before this preview: the preview is still good.
    profile = {
      ...profile,
      lastRunAt: "2026-01-02T00:00:00Z",
      previewedAt: "2026-01-02T00:01:00Z",
    };
    return r.fulfill({
      json: {
        window: { timeMin: "2026-01-01T00:00:00Z", timeMax: "2026-04-01T00:00:00Z" },
        creates: 4,
        updates: 0,
        removals: 0,
        toVerify: 0,
        unchanged: 0,
        skipped: {},
        sample: [],
        bulkDeleteGuard: false,
      },
    });
  });
  await page.route("**/api/v1/sync-profiles/p1/enable", (r) => {
    profile = { ...profile, enabled: true, health: "healthy" };
    return r.fulfill({ json: profile });
  });
  await signIn(page);
  await page.goto("/profiles");
  const summary = page.getByTestId("preview-summary");
  const reloaded = page.waitForResponse((r) => r.url().endsWith("/api/v1/sync-profiles"));
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await reloaded;
  // Leaves time for the reloaded profile to be drawn.
  await page.waitForTimeout(200);
  await expect(summary).toBeVisible();
  await page.getByRole("button", { name: "Start synchronizing" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(summary).toHaveCount(0);
});
