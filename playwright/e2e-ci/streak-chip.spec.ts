/** Streak chip in the header (#671, AC 3.32.1). */
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "../fixtures";

// The e2e-ci stack signs in as the DevTest identity at build time, so the chip shows the account streak from the daily quiz API.
test("AC 3.32.1 the header shows the account streak on every page once it is 1 or more", async ({ page }) => {
  await page.route("**/api/daily-quiz", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date: "2026-11-02",
        items: [],
        completion: { correct: 3, total: 5, completedAt: "2026-11-02T10:00:00Z" },
        streak: 2,
      }),
    });
  });

  for (const path of ["/", "/categories", "/games"]) {
    await page.goto(path);
    const chip = page.getByTestId("streak-chip");
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAccessibleName("2-day streak");
  }
});

test("AC 3.32.1 the header shows no streak chip before the first daily quiz", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("streak-chip")).toHaveCount(0);
});

// #1108: the flame badge fits at 375px and on desktop for 1, 7 and 365 days, in both themes, with no brown pill and a clean axe run.
for (const theme of ["dark", "light"] as const) {
  for (const streak of [1, 7, 365]) {
    for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
      test(`AC 3.32.1 flame badge at ${streak} days, ${theme} theme, ${viewport.width}px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.addInitScript((value: string) => window.localStorage.setItem("quizymode.theme.v1", value), theme);
        await page.route("**/api/daily-quiz", async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              date: "2026-11-02",
              items: [],
              completion: { correct: 3, total: 5, completedAt: "2026-11-02T10:00:00Z" },
              streak,
            }),
          });
        });
        await page.goto("/");
        const chip = page.getByTestId("streak-chip");
        await expect(chip).toBeVisible();
        await expect(chip).toHaveAccessibleName(`${streak}-day streak`);
        await expect(chip).toContainText(String(streak));
        const background = await chip.evaluate((el) => getComputedStyle(el.firstElementChild as Element).backgroundColor);
        expect(background).toBe("rgba(0, 0, 0, 0)");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        const axe = await new AxeBuilder({ page }).include('[data-testid="streak-chip"]').withRules(["color-contrast", "svg-img-alt"]).analyze();
        expect(axe.violations, "axe streak chip").toEqual([]);
      });
    }
  }
}
