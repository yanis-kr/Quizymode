import type { Page, TestInfo } from "@playwright/test";
import { expect } from "../fixtures";

export const collectionId = "11111111-1111-4111-8111-111111111111";
export const questions = [1, 2].map((index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  category: "languages", isPrivate: false,
  question: `Speech question ${index}`,
  correctAnswer: `Answer ${index}`,
  incorrectAnswers: ["Other", "Another"], explanation: "A short explanation.",
  createdAt: "2026-01-01T00:00:00Z", keywords: [], collections: [],
}));

declare global {
  interface Window {
    speechProbe: { spoken: SpeechSynthesisUtterance[]; canceled: number; end: () => void; fail: () => void };
  }
}

const diagnostics = new WeakMap<Page, { errors: string[]; failedRequests: string[] }>();

export async function recordSpeechDiagnostics(page: Page, testInfo: TestInfo): Promise<void> {
  const observed = diagnostics.get(page);
  await testInfo.attach("speech-browser-diagnostics", { body: JSON.stringify(observed), contentType: "application/json" });
  expect(observed?.errors ?? []).toEqual([]);
}

export async function prepareSpeech(page: Page): Promise<void> {
  const observed = { errors: [] as string[], failedRequests: [] as string[] };
  diagnostics.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") observed.errors.push(message.text()); });
  page.on("requestfailed", (request) => observed.failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`));
  await page.addInitScript(() => {
    class Utterance {
      text: string;
      lang = "";
      onend?: () => void;
      onerror?: () => void;
      constructor(text: string) { this.text = text; }
    }
    const spoken: SpeechSynthesisUtterance[] = [];
    const probe = {
      spoken, canceled: 0,
      end: () => spoken[spoken.length - 1]?.onend?.({} as SpeechSynthesisEvent),
      fail: () => spoken[spoken.length - 1]?.onerror?.({} as SpeechSynthesisErrorEvent),
    };
    Object.defineProperty(window, "speechProbe", { value: probe });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
    Object.defineProperty(window, "speechSynthesis", { value: {
      speak: (utterance: SpeechSynthesisUtterance) => spoken.push(utterance),
      cancel: () => { probe.canceled += 1; }, getVoices: () => [],
    }, configurable: true });
    localStorage.setItem("quizymode.list.show-answers.v1", "false");
  });
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/analytics/events") return route.fulfill({ status: 204 });
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/categories") return json({ categories: [{ category: "languages", count: 2, description: "Languages", averageRating: null }] });
    if (pathname === "/api/items" || pathname === "/api/items/random") return json({ items: questions, totalCount: 2, page: 1, pageSize: 10, totalPages: 1 });
    const question = questions.find((item) => pathname === `/api/items/${item.id}`);
    if (question) return json(question);
    if (pathname === `/api/collections/${collectionId}`) return json({ id: collectionId, name: "Speech examples", createdBy: "someone", createdAt: "2026-01-01T00:00:00Z", itemCount: 2, isPublic: true });
    if (pathname.endsWith("/topics")) return json([]);
    if (pathname.endsWith("/collections")) return json({ children: [], hiddenCollectionCount: 0, collections: [] });
    if (pathname === "/api/users/settings") return json({ settings: { HideAnswers: "true" } });
    if (/^\/api\/ratings\/[^/]+\/me$/.test(pathname)) return json(null);
    if (/^\/api\/ratings(\/[^/]+)?$/.test(pathname)) return json({ stats: { count: 0, averageStars: null } });
    return json({ plans: [], sessions: [], settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
}

export async function exerciseList(page: Page, path: string, touch: boolean): Promise<void> {
  await page.goto(path);
  const speaker = page.getByRole("button", { name: "Read question aloud", exact: true }).first();
  await expect(speaker).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Read answer aloud", exact: true })).toHaveCount(0);
  const box = await speaker.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  if (touch) await speaker.tap();
  else { await speaker.focus(); await page.keyboard.press("Enter"); }
  await expect(speaker).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.speechProbe.spoken.length)).toBe(1);
  expect(await page.evaluate(() => window.speechProbe.canceled)).toBe(0);
  await speaker.click();
  await expect(speaker).toHaveAttribute("aria-pressed", "false");
  await speaker.click();
  await page.evaluate(() => window.speechProbe.fail());
  await expect(page.getByRole("alert").filter({ hasText: "Speech could not play" })).toBeVisible();
  await speaker.click();
  await expect(speaker).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show answer", exact: true }).first().click();
  await page.getByRole("button", { name: "Read answer aloud", exact: true }).first().click();
  expect(await page.evaluate(() => window.speechProbe.spoken.at(-1)?.text)).toBe("Answer 1");
  await expect(speaker).toHaveAttribute("aria-pressed", "false");
}
