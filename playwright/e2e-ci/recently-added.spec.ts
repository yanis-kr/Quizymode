/** The Home "Recently Added" lane (#1078). The API is stubbed so the entries are known. */
import type { Route } from "@playwright/test";
import { test, expect } from "../fixtures";

const COLLECTION_ID = "11111111-1111-1111-1111-111111111111";
const base = { categorySlug: null, navKeyword1: null, navKeyword2: null, collectionId: null, name: null, description: null };
const entries = [
  { ...base, type: "topic", createdAt: "2026-12-12T00:00:00Z", itemCount: 195, categorySlug: "geography", navKeyword1: "country-maps" },
  { ...base, type: "topic", createdAt: "2026-12-05T00:00:00Z", itemCount: 50, categorySlug: "exams", navKeyword1: "gcp", navKeyword2: "genai-fundamentals" },
  { ...base, type: "collection", createdAt: "2026-11-12T00:00:00Z", itemCount: 570, collectionId: COLLECTION_ID, name: "GenAI Exams", description: "Practice sets" },
];

test("AC 3.0.66 on a phone, with a chosen topic, sees the labelled lane without opening Explore all topics", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  // The e2e-ci stack is signed in as the DevTest identity, so the chosen topic comes from the account.
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/users/me/interests") return json({ categories: ["history"] });
    if (pathname === "/api/home/recently-added") return json({ entries });
    return route.fallback();
  });

  await page.goto("/");

  const lane = page.getByRole("region", { name: "Recently Added" });
  await expect(lane).toBeVisible();
  await expect(page.locator("details").filter({ hasText: "Explore all topics" })).not.toHaveAttribute("open", "");

  const cards = lane.getByRole("link");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("Topic");
  await expect(cards.nth(0)).toContainText("Country Maps");
  await expect(cards.nth(0)).toHaveAttribute("href", "/categories/geography/country-maps");
  await expect(cards.nth(1)).toHaveAttribute("href", "/categories/exams/gcp/genai-fundamentals");
  await expect(cards.nth(2)).toContainText("Collection");
  await expect(cards.nth(2)).toHaveAttribute("href", new RegExp(`^/collections/${COLLECTION_ID}`));

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await cards.nth(0).click();
  await expect(page).toHaveURL(/\/categories\/geography\/country-maps/);
});

test("AC 3.0.6a on the full Home, Recently Added comes after Featured topics and before Categories, and the empty Today lane is omitted", async ({ page }) => {
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/users/me/interests") return json({ categories: [] });
    if (pathname === "/api/home/recently-added") return json({ entries });
    return route.fallback();
  });

  await page.goto("/");

  const featured = page.getByRole("region", { name: "Featured topics" });
  const today = page.getByRole("region", { name: "Today" });
  const recent = page.getByRole("region", { name: "Recently Added" });
  const categories = page.locator("section").filter({ has: page.getByText("Categories", { exact: true }) }).last();
  await expect(recent).toBeVisible();
  const top = async (locator: typeof recent) => (await locator.boundingBox())!.y;
  // A guest with no streak, plan or mistakes has no Today lane (#1113), so no empty heading is rendered.
  await expect(today).toHaveCount(0);
  expect(await top(featured)).toBeLessThan(await top(recent));
  expect(await top(recent)).toBeLessThan(await top(categories));
});
