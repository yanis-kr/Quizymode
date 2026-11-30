import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

const collectionId = "11111111-1111-4111-8111-111111111111";
const questions = [1, 2, 3].map((index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  category: "languages", isPrivate: false, question: `Return question ${index}`,
  correctAnswer: `Answer ${index}`, incorrectAnswers: ["Other", "Another"],
  explanation: "Detailed explanation. ".repeat(220),
  createdAt: "2026-01-01T00:00:00Z", keywords: [], collections: [],
}));

async function prepare(page: Page) {
  const errors: string[] = [];
  const failedRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("requestfailed", (request) => failedRequests.push(request.url()));
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/analytics/events") return route.fulfill({ status: 204 });
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/categories") return json({ categories: [{ category: "languages", count: 3 }] });
    if (pathname === "/api/items") return json({ items: questions, totalCount: 3, page: 1, pageSize: 1000, totalPages: 1 });
    const question = questions.find((item) => pathname === `/api/items/${item.id}`);
    if (question) return json(question);
    if (pathname === `/api/collections/${collectionId}`) return json({ id: collectionId, name: "Return examples", createdBy: "fixture", createdAt: "2026-01-01T00:00:00Z", itemCount: 3, isPublic: true });
    if (pathname.endsWith("/rating")) return json({ averageStars: null, count: 0 });
    if (pathname.endsWith("/me")) return json(null);
    if (/^\/api\/ratings/.test(pathname)) return json({ stats: { count: 0, averageStars: null } });
    if (pathname.endsWith("/study-plan") || pathname.endsWith("/sessions")) return json([]);
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], comments: [], totalCount: 0 });
  });
  return { errors, failedRequests };
}

for (const touch of [false, true]) {
  test.describe(touch ? "narrow touch" : "desktop keyboard", () => {
    test.use({ viewport: touch ? { width: 320, height: 640 } : { width: 1280, height: 720 }, hasTouch: touch });
    for (const collection of [false, true]) {
      test(`AC 3.6.51 AC 3.6.52 both returns restore the ${collection ? "collection" : "filtered category"} visit`, async ({ page }, testInfo) => {
        const diagnostics = await prepare(page);
        const origin = collection
          ? `/explore/collections/${collectionId}/return+examples/item/${questions[1].id}?keywords=idioms&search=Return`
          : `/explore/languages/item/${questions[1].id}?nav=german&keywords=idioms&filterType=public&search=Return&ratingMin=2`;
        await page.goto(origin);
        await expect(page.getByText(questions[1].question, { exact: true }).first()).toBeVisible();
        for (const bottom of [false, true]) {
          const details = page.getByRole("link", { name: "View question details" });
          await details.evaluate((element) => element.scrollIntoView({ block: "start" }));
          const scroll = await page.evaluate(() => window.scrollY);
          expect(scroll).toBeGreaterThan(0);
          if (touch) await details.tap();
          else { await details.focus(); await page.keyboard.press("Enter"); }
          const returns = page.getByRole("button", { name: "Back to Explore", exact: true });
          await expect(returns).toHaveCount(2);
          const control = bottom ? returns.last() : returns.first();
          if (bottom) {
            await control.scrollIntoViewIfNeeded();
            expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
            const explanation = page.getByRole("heading", { name: "Explanation", exact: true });
            expect((await control.boundingBox())!.y).toBeGreaterThan((await explanation.boundingBox())!.y);
          }
          await page.keyboard.press("Tab");
          await control.focus();
          await expect(control).toBeFocused();
          expect(await control.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          await page.screenshot({ path: testInfo.outputPath(`${bottom ? "lower" : "upper"}-return.png`), fullPage: false });
          if (touch) await control.tap();
          else await page.keyboard.press("Enter");
          await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === origin);
          await expect(page.getByText(questions[1].question, { exact: true }).first()).toBeVisible();
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, -1);
          await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
          await page.screenshot({ path: testInfo.outputPath(`${bottom ? "lower" : "upper"}-restored.png`) });
        }
        // A fresh details deep link has a valid fallback but no previous visit to restore.
        await page.goto(`/items/${questions[0].id}?return=${encodeURIComponent(origin)}`);
        await page.getByRole("button", { name: "Back to Explore", exact: true }).last().click();
        await expect(page.getByText(questions[1].question, { exact: true }).first()).toBeVisible();
        await testInfo.attach("browser-diagnostics", { body: JSON.stringify(diagnostics), contentType: "application/json" });
        expect(diagnostics.errors).toEqual([]);
        expect(diagnostics.failedRequests).toEqual([]);
      });
    }
  });
}
