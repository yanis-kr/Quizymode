/** Streak chip in the header (#671, AC 3.32.1; one quiz streak from GET /daily-questions/streak, #1111). */
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "../fixtures";

// The e2e-ci stack signs in as the DevTest identity at build time, so the chip shows the account streak from the quiz streak API.
test("AC 3.32.1 the header shows the account streak on every page once it is 1 or more", async ({ page }) => {
  await page.route("**/api/daily-questions/streak", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ streak: 2, completedToday: true }),
    });
  });

  for (const path of ["/", "/categories", "/games"]) {
    await page.goto(path);
    const chip = page.getByTestId("streak-chip");
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAccessibleName("2-day streak");
    await expect(chip).toHaveAttribute("href", "/progress");
  }
});

// #1111: a 404 from the streak route (API rolled back) falls back to the browser ledger without an error.
test("AC 3.32.1 the header falls back to the browser ledger when the streak route is 404", async ({ page }) => {
  await page.route("**/api/daily-questions/streak", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.addInitScript(() => {
    const today = new Date().toISOString().slice(0, 10);
    window.localStorage.setItem("quizymode.daily.v1", JSON.stringify({ version: 1, completions: [{ date: today, correct: 3, total: 5 }] }));
  });
  await page.goto("/");
  await expect(page.getByTestId("streak-chip")).toHaveAccessibleName("1-day streak");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("AC 3.32.1 the header shows no streak chip before the first quiz", async ({ page }) => {
  // The shared e2e-ci database may already hold DevTest completions from other specs, so a fresh account is stubbed.
  await page.route("**/api/daily-questions/streak", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ streak: 0, completedToday: false }) }),
  );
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
        await page.route("**/api/daily-questions/streak", async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ streak, completedToday: true }),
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
