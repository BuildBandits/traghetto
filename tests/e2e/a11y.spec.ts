import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Fails with the rule ids and the first offending nodes, so the report says what to fix. */
async function expectNoViolations(page: Page) {
  await page.waitForLoadState("networkidle");
  const { violations } = await new AxeBuilder({ page })
    .withTags(TAGS)
    // The wordmark is a logotype: WCAG 1.4.3 exempts it from contrast requirements.
    .exclude(".text-logo-green")
    .exclude(".text-logo-blue")
    .analyze();
  expect(
    violations.map(
      (v) =>
        `${new URL(page.url()).pathname} ${v.id}: ` +
        v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} (${n.failureSummary})`),
    ),
  ).toEqual([]);
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const path of ["/", "/privacy", "/terms", "/invite", "/nowhere"]) {
    test(`${path} has no axe violations`, async ({ page }) => {
      await page.goto(path);
      await expectNoViolations(page);
    });
  }
});

const PAGES = ["/", "/accounts", "/profiles", "/activity", "/conflicts", "/report", "/settings"];

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    test(`dashboard pages have no axe violations (${colorScheme}, ${width}px)`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectNoViolations(page);
      }
    });
  }
}
