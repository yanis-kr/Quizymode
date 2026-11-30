import { test, expect } from "../fixtures";
import { collectionId, exerciseList, prepareSpeech, recordSpeechDiagnostics } from "./speech-playback.fixtures";

test.afterEach(async ({ page }, testInfo) => recordSpeechDiagnostics(page, testInfo));

test.beforeEach(async ({ page }) => prepareSpeech(page));

test("AC 9.3.7 category and collection speakers support keyboard, retry and hidden answers", async ({ page }) => {
  test.setTimeout(90_000);
  for (const path of ["/categories/languages?view=items", `/collections/${collectionId}/speech+examples`]) {
    await exerciseList(page, path, false);
    await page.screenshot({ path: test.info().outputPath(path.startsWith("/collections") ? "collection.png" : "category.png"), fullPage: true, timeout: 15_000 });
  }
});

test("AC 9.3.7 Flashcards exposes only its visible face and navigation cancels playback", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/explore/languages");
  const question = page.getByRole("button", { name: "Read question aloud", exact: true });
  await expect(question).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Read answer aloud", exact: true })).toHaveCount(0);
  await question.click();
  await page.getByRole("button", { name: "Show answer and explanation", exact: true }).click();
  await expect(question).toHaveCount(0);
  const answer = page.getByRole("button", { name: "Read answer aloud", exact: true });
  await answer.click();
  await expect(answer).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show question", exact: true }).click();
  expect(await page.evaluate(() => window.speechProbe.canceled)).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Read question aloud", exact: true }).click();
  await page.getByRole("link", { name: "Categories", exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => window.speechProbe.canceled)).toBeGreaterThanOrEqual(3);
});


test("AC 9.3.7 Listen All skips hidden answers, pauses, resumes and stops in both lists", async ({ page }) => {
  test.setTimeout(90_000);
  for (const path of ["/categories/languages?view=items", `/collections/${collectionId}/speech+examples`]) {
    await page.goto(path);
    const listen = page.locator('button[title="Listen to all questions (answers hidden)"]');
    await expect(listen).toBeVisible();
    await listen.click();
    await page.evaluate(() => window.speechProbe.end());
    await expect.poll(() => page.evaluate(() => window.speechProbe.spoken.map((u) => u.text))).toEqual(["Speech question 1", "Speech question 2"]);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    expect(await page.evaluate(() => window.speechProbe.spoken.at(-1)?.text)).toBe("Speech question 2");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(listen).toBeVisible();
    expect(await page.evaluate(() => window.speechProbe.spoken.some((u) => u.text.startsWith("Answer")))).toBe(false);
    await page.screenshot({ path: test.info().outputPath(path.startsWith("/collections") ? "collection-listen.png" : "category-listen.png"), fullPage: true, timeout: 15_000 });
  }
});

test("AC 9.3.7 Practice reveals answer speech and unsubmitted Test keeps it hidden", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/quiz/languages?size=2");
  const question = page.getByRole("button", { name: "Read question aloud", exact: true });
  await expect(question).toBeVisible({ timeout: 30_000 });
  await question.click();
  await page.getByRole("group", { name: "Answer options" }).getByRole("button", { name: /Answer 1/ }).click();
  const answer = page.getByRole("button", { name: "Read answer aloud", exact: true });
  await expect(answer).toBeVisible();
  await answer.click();
  expect(await page.evaluate(() => window.speechProbe.spoken.at(-1)?.text)).toBe("Answer 1");
  await page.goto("/quiz/languages?size=2&mode=test");
  await page.getByRole("button", { name: "Start test", exact: true }).click();
  await expect(question).toBeVisible();
  await expect(answer).toHaveCount(0);
  await question.click();
  await expect(question).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Submit test", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit test", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.speechProbe.canceled)).toBeGreaterThan(0);
  await page.screenshot({ path: test.info().outputPath("test-answer-hidden.png"), fullPage: true, timeout: 15_000 });
});
