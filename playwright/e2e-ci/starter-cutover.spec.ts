/**
 * /start and the About hook on the starter slots (#1083), now on GET /daily-questions with a browser history (#1110). The first and last tests use the real API: a fresh Development
 * database fills the five slots at startup.
 */
import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

interface StarterItem {
  question: string;
  source?: string | null;
  questionImage?: unknown;
}

const QUESTIONS_PATH = "/api/daily-questions";
const isQuestions = (url: string): boolean => new URL(url).pathname.endsWith(QUESTIONS_PATH);

/** Every API request that could compose a starter run. */
function recordStarterRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    // The streak and completion routes (#1111) sit under /api/daily-questions/ and are not part of composing a run.
    if (/^\/api\/(daily-questions|starter\/questions|starter-pool|games\/startup)$/.test(path)) seen.push(path);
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

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 700 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

/** Plays /start to the results screen, answering the first option each time. */
async function playRun(page: Page): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await expect(page.getByText(`Question ${index + 1} of 5`)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("group", { name: "Answer options" }).getByRole("button").first().click({ timeout: 10_000 });
    await page.getByRole("button", { name: index === 4 ? "See my score" : "Next", exact: true }).click();
  }
  await expect(page.getByRole("heading", { name: "Quiz complete", exact: true })).toBeVisible();
}

for (const viewport of VIEWPORTS) {
  test(`AC 18.3.10 a second ${viewport.name} run sends seen and answered, with no horizontal overflow`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const queries: URLSearchParams[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith(QUESTIONS_PATH)) queries.push(url.searchParams);
    });

    await page.goto("/start");
    await playRun(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.has("seen")).toBe(false);

    // The history is browser-local, so another run in the same tab sends it; the first-option answers may be right or wrong.
    await page.getByRole("button", { name: "Another random five" }).click();
    await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 10_000 });
    expect(queries).toHaveLength(2);
    expect(queries[1]!.get("seen")).toBeTruthy();
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("quizymode.starter.v2") ?? "{}"));
    expect(stored.version).toBe(2);
    // The five of the first run plus question 1 of the second, which joins `seen` when it is shown (AC 3.0.29); it may repeat one of the five.
    expect(stored.seen.length).toBeGreaterThanOrEqual(5);
    expect(stored.seen.length).toBeLessThanOrEqual(6);
    // A correct first answer joins `answered`; seed one so the second request is checked for both lists.
    await page.evaluate(() => {
      const doc = JSON.parse(window.localStorage.getItem("quizymode.starter.v2") ?? "{}");
      doc.answered = doc.seen.slice(0, 1);
      window.localStorage.setItem("quizymode.starter.v2", JSON.stringify(doc));
    });
    await page.evaluate(() => window.sessionStorage.clear());
    await page.goto("/start");
    await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 10_000 });
    const last = queries[queries.length - 1]!;
    expect(last.get("seen")).toBeTruthy();
    expect(last.get("answered")).toBeTruthy();
    await page.screenshot({ path: test.info().outputPath(`start-history-${viewport.name}.png`), fullPage: true });
  });
}

test("AC 18.3.2 and AC 18.3.10 a reload restores the current run without a request, and a UTC day later the history still applies", async ({ page }) => {
  test.setTimeout(60_000);
  let calls = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(QUESTIONS_PATH)) calls += 1;
  });
  await page.goto("/start");
  await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 10_000 });
  const quiz = page.getByRole("region", { name: "Quiz" });
  // Answer options are shuffled on every mount, so the same run is the same five ids in the same order and the same question text.
  const stem = (text: string): string => text.split("Select an answer:")[0]!.replace(/\s+/g, " ").trim();
  const runIds = (): Promise<string[]> =>
    page.evaluate(() => (JSON.parse(window.sessionStorage.getItem("quizymode.starter.run.v1") ?? "{}").items ?? []).map((item: { id: string }) => item.id));
  const firstStem = stem(await quiz.innerText());
  const firstIds = await runIds();
  expect(firstIds).toHaveLength(5);
  await page.reload();
  await expect(page.getByText("Question 1 of 5")).toBeVisible({ timeout: 10_000 });
  expect(calls).toBe(1);
  expect(stem(await quiz.innerText())).toBe(firstStem);
  expect(await runIds()).toEqual(firstIds);

  // The history is dated per entry, not per day: an entry a day old is still sent after a UTC date change.
  await page.evaluate(() => {
    const day = 24 * 60 * 60 * 1000;
    const doc = JSON.parse(window.localStorage.getItem("quizymode.starter.v2") ?? "{}");
    doc.seen = doc.seen.map((entry: { id: string; at: number }) => ({ ...entry, at: entry.at - day }));
    window.localStorage.setItem("quizymode.starter.v2", JSON.stringify(doc));
    window.sessionStorage.clear();
  });
  const secondRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith(QUESTIONS_PATH));
  await page.goto("/start");
  expect(new URL((await secondRequest).url()).searchParams.get("seen")).toBeTruthy();
});
