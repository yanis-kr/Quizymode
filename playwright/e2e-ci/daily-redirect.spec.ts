/** The Daily quiz is retired (#1113, AC 3.13.18 and AC 3.13.20): its old addresses open the one quiz at /start. */
import { test, expect } from "../fixtures";

for (const path of ["/daily", "/daily/archive", "/daily/archive/2026-12-01"]) {
  test(`AC 3.13.18 ${path} opens /start`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

test("AC 3.13.20 /admin/daily-quiz shows the not-found page", async ({ page }) => {
  await page.goto("/admin/daily-quiz");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
});
