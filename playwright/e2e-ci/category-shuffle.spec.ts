/**
 * Shareable shuffle on category, topic and all-categories Lists (#996, AC 3.5.23 to AC 3.5.27). The API is stubbed,
 * so the data is fixed; every /api/items request is recorded to check the forwarded shuffleSeed. Screenshots at
 * 375 px and 1280 px are saved as evidence.
 */
import { test, expect } from "../fixtures";
import type { Page, Request, Route } from "@playwright/test";
import path from "node:path";

const SHOT_DIR = process.env.CATEGORY_SHUFFLE_SHOTS ?? path.join("playwright", "test-results", "category-shuffle");
const SEED = /^[A-Za-z0-9]{6,32}$/;
const TOTAL = 12;

const makeItem = (index: number) => ({
  id: `00000000-0000-0000-0000-${index.toString().padStart(12, "0")}`,
  category: "Languages",
  isPrivate: false,
  question: `Shuffle question ${index}`,
  correctAnswer: `Answer ${index}`,
  incorrectAnswers: ["Wrong A", "Wrong B"],
  explanation: "",
  createdAt: "2026-01-01T00:00:00Z",
  keywords: ["german", "idioms", "funny"].map((name, i) => ({ id: `k${i}`, name, isPrivate: false })),
  collections: [],
});

interface ItemsRequest {
  page: number;
  pageSize: number;
  shuffleSeed: string | null;
}

/** Stubs /api/*, records every List request (pageSize 1 is the landing count) and serves `total` items paged. */
async function stubApi(page: Page, total = TOTAL): Promise<ItemsRequest[]> {
  const requests: ItemsRequest[] = [];
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    // Only API calls are stubbed; source modules under /src/api/ must load normally.
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname.endsWith("/api/categories")) {
      return json({ categories: [{ category: "Languages", count: total, description: "Languages", averageRating: null }] });
    }
    if (pathname.endsWith("/api/items")) {
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "10");
      if (pageSize !== 1) requests.push({ page: pageNum, pageSize, shuffleSeed: url.searchParams.get("shuffleSeed") });
      const all = Array.from({ length: total }, (_, i) => makeItem(i + 1));
      const start = (pageNum - 1) * pageSize;
      return json({
        items: all.slice(start, start + pageSize),
        totalCount: total,
        page: pageNum,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
      });
    }
    if (pathname.endsWith("/api/users/settings")) return json({ settings: {} });
    if (pathname.endsWith("/api/keywords/item-tags")) return json({ names: [] });
    if (pathname.endsWith("/api/featured")) return json({ sets: [], collections: [] });
    if (pathname.endsWith("/api/games/roster")) return json({ items: [], scopes: [] });
    if (pathname.endsWith("/api/keywords")) {
      return json({ keywords: [{ name: "german", itemCount: total, averageRating: null, navigationRank: 1, description: null }] });
    }
    if (/^\/api\/ratings\/[^/]+\/me$/.test(pathname)) return json(null);
    if (/^\/api\/ratings\/[^/]+$/.test(pathname)) return json({ stats: { count: 0, averageStars: null, itemId: null } });
    if (pathname.endsWith("/api/ratings/bulk")) return json({});
    if (pathname.endsWith("/api/comments")) return json({ comments: [], totalCount: 0 });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return requests;
}

const isListRequest = (request: Request) => {
  const url = new URL(request.url());
  return url.pathname.endsWith("/api/items") && url.searchParams.get("pageSize") !== "1";
};

const seedOf = (page: Page) => new URL(page.url()).searchParams.get("random");
const paramOf = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
const shuffleButton = (page: Page) => page.getByRole("button", { name: /^(Shuffle|Reshuffle)$/ });
const shuffleChip = (page: Page) => page.getByRole("button", { name: "Remove shuffle, back to default order" });

test.describe("Category shuffle (#996)", () => {
  test("AC 3.5.23 category, topic and all Lists show Shuffle and open unseeded in the existing order", async ({ page }) => {
    for (const url of ["/categories/languages?view=items", "/categories/languages/german?view=items", "/categories/all?view=items"]) {
      const requests = await stubApi(page);
      await page.goto(url);
      await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Shuffle", exact: true })).toBeVisible();
      await expect(shuffleChip(page)).toHaveCount(0);
      expect(requests.every((r) => r.shuffleSeed === null)).toBe(true);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  for (const value of ["", "ab", "bad-seed!"]) {
    test(`AC 3.5.23 an invalid random value ${JSON.stringify(value)} falls back to the existing order and leaves the URL`, async ({ page }) => {
      const requests = await stubApi(page);
      await page.goto(`/categories/languages/german/idioms?view=items&random=${encodeURIComponent(value)}`);
      await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
      await expect.poll(() => new URL(page.url()).searchParams.has("random")).toBe(false);
      expect(requests.every((r) => r.shuffleSeed === null)).toBe(true);
    });
  }

  test("AC 3.5.24 Shuffle on a later page sets a seed, returns to page 1, keeps filters and page size; Reshuffle replaces the seed", async ({ page }) => {
    await stubApi(page);
    await page.goto("/categories/languages/german/idioms?view=items&page=2&pagesize=5&keywords=funny");
    await expect(page.getByText("Shuffle question 6", { exact: true })).toBeVisible();

    const shuffled = page.waitForRequest((r) => isListRequest(r) && new URL(r.url()).searchParams.has("shuffleSeed"));
    await page.getByRole("button", { name: "Shuffle", exact: true }).click();
    const request = new URL((await shuffled).url());

    await expect.poll(() => seedOf(page) ?? "").toMatch(SEED);
    const seed = seedOf(page)!;
    expect(request.searchParams.get("shuffleSeed")).toBe(seed);
    expect(request.searchParams.get("page")).toBe("1");
    expect(paramOf(page, "page")).toBe("1");
    expect(paramOf(page, "pagesize")).toBe("5");
    expect(paramOf(page, "keywords")).toBe("funny");

    await page.getByRole("button", { name: "Reshuffle", exact: true }).click();
    await expect.poll(() => seedOf(page)).not.toBe(seed);
    expect(seedOf(page) ?? "").toMatch(SEED);
  });

  test("AC 3.5.25 paging and back/forward keep the seed; the copied URL sends the same request in a clean context", async ({ page, browser }) => {
    const requests = await stubApi(page);
    await page.goto("/categories/languages/german/idioms?view=items&pagesize=5&keywords=funny");
    await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Shuffle", exact: true }).click();
    await expect.poll(() => seedOf(page) ?? "").toMatch(SEED);
    const seed = seedOf(page)!;

    await page.getByRole("button", { name: /next/i }).first().click();
    await expect.poll(() => paramOf(page, "page")).toBe("2");
    expect(seedOf(page)).toBe(seed);
    await expect.poll(() => requests.at(-1)).toEqual({ page: 2, pageSize: 5, shuffleSeed: seed });

    await page.goBack();
    await expect.poll(() => paramOf(page, "page")).toBe("1");
    expect(seedOf(page)).toBe(seed);
    await page.goForward();
    await expect.poll(() => paramOf(page, "page")).toBe("2");
    expect(seedOf(page)).toBe(seed);

    const sharedUrl = page.url();
    const clean = await browser.newContext();
    const other = await clean.newPage();
    const otherRequests = await stubApi(other);
    await other.goto(sharedUrl);
    await expect(other.getByText("Shuffle question 6", { exact: true })).toBeVisible();
    expect(otherRequests.at(-1)).toEqual({ page: 2, pageSize: 5, shuffleSeed: seed });
    await clean.close();
  });

  test("AC 3.5.25 the client-filtered path (pageSize 1000) forwards the seed and slices locally", async ({ page }) => {
    const requests = await stubApi(page);
    await page.goto("/categories/languages/german/idioms?view=items&pagesize=5&search=question&random=abc123xyz");
    await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
    await expect.poll(() => requests.at(-1)).toEqual({ page: 1, pageSize: 1000, shuffleSeed: "abc123xyz" });
    await expect(page.getByText(/^Shuffle question \d+$/)).toHaveCount(5);
  });

  test("AC 3.5.26 the chip and Clear all restore the default order on page 1; Back restores the shuffle; scope change drops it; detail return keeps it", async ({ page }) => {
    const requests = await stubApi(page);
    await page.goto("/categories/languages/german/idioms?view=items&pagesize=5&keywords=funny");
    await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
    const before = page.url();

    await page.getByRole("button", { name: "Shuffle", exact: true }).click();
    await expect.poll(() => seedOf(page) ?? "").toMatch(SEED);
    const seed = seedOf(page)!;
    // Shuffle pushed a history entry: Back returns to the unseeded URL.
    await page.goBack();
    await expect(page).toHaveURL(before);
    await page.goForward();
    await expect.poll(() => seedOf(page)).toBe(seed);

    // The item-detail link returns to the seeded List.
    const detailHref = await page.getByTitle("View question details").first().getAttribute("href");
    expect(new URL(detailHref!, "http://x").searchParams.get("return")).toContain(`random=${seed}`);

    await shuffleChip(page).click();
    await expect.poll(() => seedOf(page)).toBeNull();
    expect(paramOf(page, "page")).toBe("1");
    await expect.poll(() => requests.at(-1)?.shuffleSeed).toBeNull();

    await page.getByRole("button", { name: "Shuffle", exact: true }).click();
    await expect.poll(() => seedOf(page) ?? "").toMatch(SEED);
    await page.getByRole("button", { name: /^Filters/ }).click();
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.poll(() => seedOf(page)).toBeNull();
    expect(paramOf(page, "page")).toBe("1");
    await page.getByRole("button", { name: "Close filters" }).click();

    await page.getByRole("button", { name: "Shuffle", exact: true }).click();
    await expect.poll(() => seedOf(page) ?? "").toMatch(SEED);
    await page.getByRole("group", { name: "Active filters" }).getByRole("button", { name: "Remove filter idioms" }).click();
    await expect(page).toHaveURL(/\/categories\/languages\/german\?/);
    expect(seedOf(page)).toBeNull();
  });

  test("AC 3.5.27 Shuffle is hidden for fewer than 2 questions", async ({ page }) => {
    await stubApi(page, 1);
    await page.goto("/categories/languages/german/idioms?view=items");
    await expect(page.getByText("Shuffle question 1", { exact: true })).toBeVisible();
    await expect(shuffleButton(page)).toHaveCount(0);
  });

  test("AC 3.5.27 the button is named Shuffle/Reshuffle, has a 44 px target, keeps focus and the live region announces", async ({ page }) => {
    test.setTimeout(60_000);
    for (const [width, height] of [[375, 812], [1280, 900]] as const) {
      await page.setViewportSize({ width, height });
      await stubApi(page);
      await page.goto("/categories/languages/german/idioms?view=items&pagesize=5");
      const button = page.getByRole("button", { name: "Shuffle", exact: true });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);

      await button.focus();
      await page.keyboard.press("Enter");
      const reshuffle = page.getByRole("button", { name: "Reshuffle", exact: true });
      await expect(reshuffle).toBeFocused();
      await expect(page.getByRole("status").filter({ hasText: "Questions shuffled." })).toHaveCount(1);
      await page.screenshot({ path: path.join(SHOT_DIR, `shuffled-${width}.png`), fullPage: false });
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });
});
