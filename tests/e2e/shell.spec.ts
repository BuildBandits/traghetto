import { expect, test } from "@playwright/test";

test("dashboard shell shows navigation and API status", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await expect(page.getByTestId("api-status")).toHaveText("ok (v0.1.0)");

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Sync Profiles" }).click();
  await expect(page).toHaveURL(/\/profiles$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sync Profiles");
  await expect(nav.getByRole("link", { name: "Sync Profiles" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("deep links are served by the SPA fallback", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
});
