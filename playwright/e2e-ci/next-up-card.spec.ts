/** State-aware Home for returning visitors (#670, AC 3.31.1, AC 3.31.4). */
import { test, expect } from "../fixtures";

// The e2e-ci stack signs in as the DevTest identity at build time, so there is no guest; the completed quiz comes from
// the account's study sessions instead (AC 3.31.1 covers guests and signed-in accounts alike).
const SESSION = {
  id: "11111111-1111-4111-8111-111111111111",
  origin: "quiz",
  runId: "e2e-next-up-run",
  completedAt: new Date(Date.now() - 60_000).toISOString(),
  correct: 3,
  total: 5,
  source: { kind: "global", filterKeywords: [] },
  missedItemIds: [],
  mode: "quiz",
};

test("AC 3.31.1 an account with a completed quiz sees one Next up card instead of the first-visit hero", async ({ page }) => {
  await page.route(/\/api\/study-sessions(\?|$)/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessions: [SESSION] }),
    });
  });
  await page.goto("/");
  const card = page.getByTestId("next-up-card");
  await expect(card).toBeVisible();
  await expect(card.getByText("Next up", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Learn something new in five questions." })).toHaveCount(0);
});

test("AC 3.31.4 a visitor with no completed quiz still sees the first-visit hero", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Learn something new in five questions." })).toBeVisible();
  await expect(page.getByTestId("next-up-card")).toHaveCount(0);
});

async function stubSessionsAndStreak(page: import("@playwright/test").Page, streak: { streak: number; completedToday: boolean }): Promise<void> {
  await page.route(/\/api\/study-sessions(\?|$)/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [SESSION] }) });
  });
  await page.route("**/api/daily-questions/streak", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(streak) }),
  );
}

// #1113: one five-question action; the returning card says whether today is counted. No Daily wording anywhere.
test("AC 3.31.2 the returning card offers Play a 5-question quiz until today is counted, with no Daily text", async ({ page }) => {
  await stubSessionsAndStreak(page, { streak: 3, completedToday: false });
  await page.goto("/");
  const card = page.getByTestId("next-up-card");
  await expect(card.getByRole("link", { name: "Play a 5-question quiz" })).toHaveAttribute("href", "/start");
  await expect(page.getByTestId("next-up-today")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/daily quiz|today's set/i);
  await expect(page.locator('a[href="/daily"]')).toHaveCount(0);
});

test("AC 3.31.2 the returning card shows the done-today state line once today is counted", async ({ page }) => {
  await stubSessionsAndStreak(page, { streak: 3, completedToday: true });
  await page.goto("/");
  await expect(page.getByTestId("next-up-today")).toHaveText("Done today · 3-day streak. Come back tomorrow to keep it going.");
  // Whatever the primary action is, the card carries exactly one /start link, named Play another 5 (or the primary itself).
  await expect(page.getByTestId("next-up-card").locator('a[href="/start"]')).toHaveCount(1);
  await expect(page.getByTestId("next-up-card").locator('a[href="/start"]')).toHaveText(/Play another 5/);
  await expect(page.locator("body")).not.toContainText(/daily quiz|today's set/i);
});
