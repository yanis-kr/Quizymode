/** Spoiler-free /start result share (#674, #1113, AC 3.34.2): copy on desktop, the native share sheet where the browser has one. */
import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

const ids = ["a", "b", "c", "d", "e"];

function item(id: string) {
  return {
    id: `00000000-0000-0000-0000-00000000000${ids.indexOf(id) + 1}`,
    category: "trivia",
    isPrivate: false,
    question: `Share question ${id}`,
    correctAnswer: `Share right ${id}`,
    incorrectAnswers: [`Share wrong ${id}`],
    explanation: "",
    createdAt: "2026-10-01T00:00:00Z",
    keywords: [],
    collections: [],
  };
}

/** A fixed five-question /start, so the test does not depend on the seeded pool; the completion routes are stubbed too. */
async function stubStart(page: Page): Promise<void> {
  await page.route("**/api/daily-questions**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname.endsWith("/streak")) return json({ streak: 3, completedToday: true });
    if (pathname.endsWith("/completions")) return json({ created: true, streak: 3 });
    return json({ items: ids.map(item) });
  });
}

/** Answers the first four questions right and the last one wrong, then opens the share dialog. */
async function finishAndOpenShare(page: Page): Promise<void> {
  await page.goto("/start");
  for (const id of ids.slice(0, 4)) {
    await page.getByRole("button", { name: new RegExp(`Share right ${id}`) }).click({ timeout: 15_000 });
    await page.getByRole("button", { name: "Next" }).click();
  }
  await page.getByRole("button", { name: /Share wrong e/ }).click();
  await page.getByRole("button", { name: "See my score" }).click();
  await page.getByRole("button", { name: "Share result" }).click();
}

function expectSpoilerFree(text: string): void {
  expect(text).toContain("I scored 4/5 on a Quizymode quiz");
  expect(text).toContain("/start");
  expect(text).not.toMatch(/Share question|Share right|Share wrong/);
}

test("AC 3.34.2 desktop: Copy writes the spoiler-free text to the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await stubStart(page);
  await finishAndOpenShare(page);

  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  expectSpoilerFree(await page.evaluate(() => navigator.clipboard.readText()));
});

test("AC 3.34.2 mobile: Share via... hands the spoiler-free text to the native share sheet", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __shared: ShareData[] }).__shared = [];
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        (window as unknown as { __shared: ShareData[] }).__shared.push(data);
        return Promise.resolve();
      },
    });
  });
  await stubStart(page);
  await finishAndOpenShare(page);

  await page.getByRole("button", { name: "Share via…" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: ShareData[] }).__shared.length))
    .toBe(1);
  const shared = await page.evaluate(() => (window as unknown as { __shared: ShareData[] }).__shared[0]!);
  expectSpoilerFree(`${shared.text ?? ""}\n${shared.url ?? ""}`);
});
