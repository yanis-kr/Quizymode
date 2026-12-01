import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const collectionId = "11111111-1111-4111-8111-111111111111";
const otherCollectionId = "22222222-2222-4222-8222-222222222222";
const term = "orbitneedle";
const listPath = `/collections/${collectionId}/search+examples`;
const questions = Array.from({ length: 6 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  category: "languages",
  isPrivate: false,
  question: index === 0 ? "Question orbitneedle" : `Search question ${index + 1}`,
  correctAnswer: index === 1 ? "Answer orbitneedle" : `Answer ${index + 1}`,
  incorrectAnswers: index === 2 ? ["Other orbitneedle", "Another"] : ["Other", "Another"],
  explanation: index === 3 ? "Explanation orbitneedle" : "Fixture explanation.",
  createdAt: "2026-01-01T00:00:00Z",
  keywords: [],
  collections: [],
}));

async function prepare(page: Page) {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url() + (request.postData() ?? ""));
  });
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) => route.fulfill({
    contentType: "text/javascript",
    body: "export const parseDevTestUser = () => null; export const devTestIdentity = () => null; export const devTestAuthorization = () => null;",
  }));
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/items") return json({ items: questions, totalCount: 6, page: 1, pageSize: 1000, totalPages: 1 });
    const item = questions.find((candidate) => pathname === `/api/items/${candidate.id}`);
    if (item) return json(item);
    if (pathname === `/api/collections/${collectionId}` || pathname === `/api/collections/${otherCollectionId}`) {
      return json({ id: pathname.split("/").at(-1), name: "Search examples", createdBy: "fixture", createdAt: "2026-01-01T00:00:00Z", itemCount: 6, isPublic: true, isDiscoverable: true });
    }
    if (/^\/api\/collections\/[^/]+\/collections$/.test(pathname)) return json({ children: [], hiddenCollectionCount: 0 });
    if (pathname.endsWith("/topics") || pathname.endsWith("/children") || pathname.endsWith("/study-plan") || pathname.endsWith("/sessions")) return json([]);
    if (pathname.endsWith("/rating")) return json({ averageStars: null, count: 0, myStars: null });
    if (pathname.endsWith("/me")) return json(null);
    if (pathname.startsWith("/api/ratings")) return json({ stats: { averageStars: null, count: 0 } });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], comments: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return { requests, errors };
}

async function searchList(page: Page, search = "  OrBiTnEeDlE  ") {
  await page.goto(listPath);
  await page.getByRole("searchbox", { name: "Search questions in this collection" }).fill(search);
  await expect(page.getByText("6 questions", { exact: true })).toBeVisible();
}

async function expectFilteredCard(page: Page, count = 4) {
  await expect(page.getByText(new RegExp(`^[1-4] of ${count}$`))).toBeVisible();
  const id = new URL(page.url()).pathname.split("/item/")[1];
  expect(questions.slice(0, count).some((item) => item.id === id)).toBe(true);
  await expect(page.getByText(questions.find((item) => item.id === id)!.question, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Search question 5", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Search question 6", { exact: true })).toHaveCount(0);
}

test("AC 1.5.15 both collection Flashcards controls keep the complete text-match subset through navigation, Shuffle and Restart", async ({ page }) => {
  test.setTimeout(90_000);
  const diagnostics = await prepare(page);
  for (const entry of ["header", "tab"]) {
    await page.evaluate(() => localStorage.removeItem("quizymode.flashcards.shuffle.v1")).catch(() => {});
    await searchList(page);
    for (const item of questions.slice(0, 4)) await expect(page.getByText(item.question, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Search question 5", { exact: true })).toHaveCount(0);
    if (entry === "header") await page.getByRole("link", { name: "Flashcards", exact: true }).click();
    else await page.getByRole("tab", { name: "Flashcards", exact: true }).click();
    await expect(page.getByText("Search: OrBiTnEeDlE", { exact: true })).toBeVisible();
    await expectFilteredCard(page);
    await page.getByRole("button", { name: "Next", exact: true }).first().click();
    await expect(page.getByText("2 of 4", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Previous", exact: true }).first().click();
    await expect(page.getByText("1 of 4", { exact: true })).toBeVisible();
    await page.getByRole("switch", { name: "Shuffle" }).click();
    const seen: string[] = [];
    for (let index = 1; index <= 4; index += 1) {
      await expect(page.getByText(`${index} of 4`, { exact: true })).toBeVisible();
      await expectFilteredCard(page);
      seen.push(new URL(page.url()).pathname.split("/item/")[1]);
      await page.getByRole("button", { name: index === 4 ? "Finish" : "Next", exact: true }).first().click();
    }
    expect(seen.sort()).toEqual(questions.slice(0, 4).map((item) => item.id));
    await expect(page.getByRole("heading", { name: "Deck complete" })).toBeVisible();
    await page.getByRole("button", { name: "Restart deck", exact: true }).click();
    await expectFilteredCard(page);
    await page.screenshot({ path: test.info().outputPath(`filtered-deck-${entry}.png`), fullPage: true });
  }
  expect(diagnostics.errors).toEqual([]);
});

test("AC 1.5.16 search survives card details, List return and Browser Back, clears to the full deck and stays out of URLs and analytics", async ({ page }) => {
  test.setTimeout(90_000);
  const diagnostics = await prepare(page);
  await searchList(page);
  await page.getByRole("tab", { name: "Flashcards", exact: true }).click();
  await expectFilteredCard(page);
  await page.getByRole("button", { name: "Next", exact: true }).first().click();
  await expect(page.getByText("2 of 4", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show answer and explanation", exact: true }).click();
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  const origin = page.url();
  await page.getByRole("link", { name: "View question details", exact: true }).click();
  await page.getByRole("button", { name: "Back to Explore", exact: true }).first().click();
  await expect(page).toHaveURL(origin);
  await expect(page.getByText("Search: OrBiTnEeDlE", { exact: true })).toBeVisible();
  await expect(page.getByText("2 of 4", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show answer and explanation", exact: true }).click();
  await expect(page.getByRole("button", { name: "Got it", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  const input = page.getByRole("searchbox", { name: "Search questions in this collection" });
  await expect(input).toHaveValue("  OrBiTnEeDlE  ");
  await expect(page.getByText("6 questions", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Flashcards", exact: true }).click();
  await expectFilteredCard(page);
  await page.getByRole("tab", { name: "List", exact: true }).click();
  await expect(input).toHaveValue("  OrBiTnEeDlE  ");
  await page.screenshot({ path: test.info().outputPath("restored-list-search.png"), fullPage: true });
  await input.fill("");
  await page.getByRole("link", { name: "Flashcards", exact: true }).click();
  await expect(page.getByText("1 of 6", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Search:/)).toHaveCount(0);
  await page.goto(`/collections/${otherCollectionId}/search+examples`);
  await expect(input).toHaveValue("");
  await expect(page.getByText("Search question 6", { exact: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Flashcards", exact: true }).click();
  await expect(page.getByText("1 of 6", { exact: true })).toBeVisible();
  expect(page.url().toLowerCase()).not.toContain(term);
  expect(diagnostics.requests.join("\n").toLowerCase()).not.toContain(term);
  expect(diagnostics.errors).toEqual([]);
});

test("AC 1.5.17 a filtered collection renders no excluded direct item while loading or with zero matches and returns to List", async ({ page }) => {
  test.setTimeout(90_000);
  const diagnostics = await prepare(page);
  await searchList(page, "missingneedle");
  await page.getByRole("tab", { name: "Flashcards", exact: true }).click();
  await expect(page.getByText("No questions match “missingneedle”.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to List", exact: true }).click();
  const input = page.getByRole("searchbox", { name: "Search questions in this collection" });
  await expect(input).toHaveValue("missingneedle");
  await input.fill(term);
  await page.getByRole("tab", { name: "Flashcards", exact: true }).click();
  await expectFilteredCard(page);

  let releaseRoster!: () => void;
  const pendingRoster = new Promise<void>((resolve) => { releaseRoster = resolve; });
  await page.route("**/api/items?**", async (route) => {
    await pendingRoster;
    return route.fulfill({ json: { items: questions, totalCount: 6, page: 1, pageSize: 1000, totalPages: 1 } });
  });
  await page.evaluate((excludedId) => {
    history.replaceState(history.state, "", location.pathname.replace(/\/item\/[^/]+$/, `/item/${excludedId}`));
  }, questions[5].id);
  await page.reload();
  await expect(page.getByText("Search question 6", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Question orbitneedle", { exact: true })).toHaveCount(0);
  releaseRoster();
  await expect(page.getByText("1 of 4", { exact: true })).toBeVisible();
  await expect(page.getByText("Question orbitneedle", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Search question 6", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("excluded-deep-link-filtered-deck.png"), fullPage: true });
  expect(diagnostics.errors).toEqual([]);
});
