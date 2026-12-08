import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const entries = ["flags", "places", "space", "animals", "food"].map((world, index) => ({
  world,
  wowLine: `A fact about ${world}.`,
  item: {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    category: "trivia",
    isPrivate: false,
    question: `Starter ${world} question`,
    correctAnswer: "Fixture correct answer",
    incorrectAnswers: ["Fixture wrong answer"],
    explanation: "The fixture answer is correct.",
    createdAt: "2026-01-01T00:00:00Z",
    keywords: [],
    collections: [],
    questionImage: world === "flags" ? { key: "curated:flags/fr", altText: "Fixture French flag" } : null,
  },
}));

async function prepareSignedOutFixture(page: Page): Promise<void> {
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "text/javascript",
    body: [
      "export const parseDevTestUser = () => null;",
      "export const devTestIdentity = () => null;",
      "export const devTestAuthorization = () => null;",
    ].join("\n"),
  }));
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (!pathname.startsWith("/api/")) return route.fallback();
    const body = pathname.endsWith("/games/startup/questions")
      ? { collectionId: "44444444-4444-4444-8444-444444444444", name: "Starter", items: entries.map((entry) => entry.item) }
      : { settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

test("AC 3.21.15 a signed-out starter run scores four answers after a loaded picture is manually skipped", async ({ page }) => {
  test.setTimeout(60_000);
  await prepareSignedOutFixture(page);
  await page.goto("/start");
  await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 15_000 });
  const picture = page.getByAltText("Fixture French flag", { exact: true });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  const answers = page.getByRole("group", { name: "Answer options" });
  await expect(answers.getByRole("button", { name: /Fixture correct answer/ })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("loaded-picture-before-skip.png"), fullPage: true });
  await page.getByRole("button", { name: "Skip question", exact: true }).click();

  for (let question = 2; question <= 5; question += 1) {
    await expect(page.getByText(`Question ${question} of 5`)).toBeVisible();
    await answers.getByRole("button", { name: /Fixture correct answer/ }).click();
    await expect(page.getByRole("button", { name: "Skip question", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: question === 5 ? "See my score" : "Next", exact: true }).click();
  }

  await expect(page.getByRole("heading", { name: "Quiz complete", exact: true })).toBeVisible();
  await expect(page.getByText("You got 4 of 4.", { exact: true })).toBeVisible();
  await expect(page.getByText("1 question skipped. Not scored.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a free account", exact: true })).toBeVisible();
  await expect(page.getByText(/picture was unavailable/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("starter-neutral-skip-results.png"), fullPage: true });
});
