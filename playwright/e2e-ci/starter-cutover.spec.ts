/**
 * /start and the About hook on the starter slots (#1083). The first and last tests use the real API: a fresh Development
 * database fills the five slots at startup.
 */
import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

interface StarterItem {
  question: string;
  source?: string | null;
  questionImage?: unknown;
}

const QUESTIONS_PATH = "/api/starter/questions";
const isQuestions = (url: string): boolean => new URL(url).pathname.endsWith(QUESTIONS_PATH);

/** Every API request that could compose a starter run. */
function recordStarterRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/(starter\/questions|starter-pool|games\/startup)/.test(path)) seen.push(path);
  });
  return seen;
}

test("AC 18.3.1 /start makes one request and plays the five questions in slot order", async ({ page }) => {
  test.setTimeout(60_000);
  const requests = recordStarterRequests(page);
  const responsePromise = page.waitForResponse((response) => isQuestions(response.url()), { timeout: 15_000 });
  await page.goto("/start");
  const { items } = (await (await responsePromise).json()) as { items: StarterItem[] };
  expect(items).toHaveLength(5);

  for (let index = 0; index < 5; index += 1) {
    await expect(page.getByText(`Question ${index + 1} of 5`)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(items[index]!.question, { exact: true })).toBeVisible();
    await page.getByRole("group", { name: "Answer options" }).getByRole("button").first().click({ timeout: 10_000 });
    await page.getByRole("button", { name: index === 4 ? "See my score" : "Next", exact: true }).click();
  }

  await expect(page.getByRole("heading", { name: "Quiz complete", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/start$/);
  expect(requests).toEqual([QUESTIONS_PATH]);
});

test("AC 18.3.1 when the request fails /start offers Retry and Browse topics without redirecting", async ({ page }) => {
  let calls = 0;
  await page.route(
    (url) => url.pathname.endsWith(QUESTIONS_PATH),
    (route) => {
      calls += 1;
      return calls === 1 ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" }) : route.continue();
    },
  );
  await page.goto("/start");

  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("link", { name: "Browse topics" })).toHaveAttribute("href", "/categories");
  await expect(page).toHaveURL(/\/start$/);
  await page.screenshot({ path: test.info().outputPath("start-unavailable.png"), fullPage: true });
  await page.getByRole("button", { name: "Retry" }).click();

  await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 10_000 });
});

test("AC 18.3.1 after 8 seconds without an answer /start offers Retry and Browse topics", async ({ page }) => {
  test.setTimeout(45_000);
  await page.route(
    (url) => url.pathname.endsWith(QUESTIONS_PATH),
    () => new Promise<void>(() => undefined),
  );
  await page.goto("/start");

  await expect(page.getByText("Still loading. One moment.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("link", { name: "Browse topics" })).toBeVisible();
  await expect(page).toHaveURL(/\/start$/);
});

test("AC 18.3.5 About shows the first text question of the starter endpoint", async ({ page }) => {
  const responsePromise = page.waitForResponse((response) => isQuestions(response.url()), { timeout: 15_000 });
  await page.goto("/about");
  const { items } = (await (await responsePromise).json()) as { items: StarterItem[] };
  const firstText = items.find((item) => !item.questionImage && item.source);
  expect(firstText, "a text question with a source in the response").toBeTruthy();

  await expect(page.getByTestId("about-hook-question")).toHaveText(firstText!.question);
});
