import { test, expect } from "../../fixtures";
import { exerciseList, prepareSpeech, recordSpeechDiagnostics } from "../speech-playback.fixtures";

// Linux WebKit can need more than the default 3s to establish touch-target stability.
test.use({ actionTimeout: 15_000 });

test.afterEach(async ({ page }, testInfo) => recordSpeechDiagnostics(page, testInfo));

test("AC 9.3.7 touch speech controls fit 320px and supported engines run a desktop viewport", async ({ page }) => {
  test.setTimeout(90_000);
  await prepareSpeech(page);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await exerciseList(page, "/categories/languages?view=items", true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`speech-${width}.png`), fullPage: true, timeout: 15_000 });
  }
});


test("AC 9.3.7 touch users can play revealed Flashcards and Quiz answers", async ({ page }) => {
  test.setTimeout(60_000);
  await prepareSpeech(page);
  await page.goto("/explore/languages");
  await page.getByRole("button", { name: "Read question aloud", exact: true }).tap();
  await expect(page.getByRole("button", { name: "Read answer aloud", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Show answer and explanation", exact: true }).tap();
  const answer = page.getByRole("button", { name: "Read answer aloud", exact: true });
  await answer.tap();
  await expect(answer).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("touch-flashcard.png"), fullPage: true, timeout: 15_000 });
  await page.goto("/quiz/languages?size=2");
  await page.getByRole("button", { name: "Read question aloud", exact: true }).tap();
  await expect(answer).toHaveCount(0);
  await page.getByRole("group", { name: "Answer options" }).getByRole("button", { name: /Answer 1/ }).tap();
  await answer.tap();
  await expect(answer).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("touch-quiz.png"), fullPage: true, timeout: 15_000 });
});
