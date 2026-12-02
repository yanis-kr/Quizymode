/**
 * Discover on a phone (#899). The e2e-ci web build signs in as the DevTest identity, so the test serves a copy of that
 * one module which reports no identity (as ux-first-run.spec.ts does): the app then behaves as it does for a visitor.
 * The API is stubbed, so the page does not depend on which public collections exist.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

async function signOut(page: Page): Promise<void> {
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: [
        "export const parseDevTestUser = () => null;",
        "export const devTestIdentity = () => null;",
        "export const devTestAuthorization = () => null;",
      ].join("\n"),
    }),
  );
}

const names = ["World Capitals and Their Landmarks", "Aha Moment Trivia", "Cloud Practitioner Warm-up"];
const collections = names.map((name, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  name,
  description: "A short public set to practise with, one question at a time.",
  createdBy: "seeder",
  createdAt: "2026-01-01T00:00:00Z",
  itemCount: 20,
  isBookmarked: false,
}));

async function stubApi(page: Page): Promise<void> {
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    // Only API calls are stubbed; source modules under /src/ must load normally.
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname.endsWith("/api/collections/discover")) return json({ items: collections, totalCount: collections.length });
    const detail = collections.find((collection) => pathname === `/api/collections/${collection.id}`);
    if (detail) return json(detail);
    if (pathname.endsWith("/rating")) return json({ count: 0, averageStars: null, myStars: null });
    // Unknown endpoints get every list field empty so no page hook reads undefined.
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
}

test("AC 1.3.8 a signed-out visitor sees the first public collection on a 375x812 phone without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signOut(page);
  await stubApi(page);
  await page.goto("/collections");

  await expect(page.getByRole("button", { name: "Mine", exact: true })).toBeDisabled();
  await expect(page.getByText("3 public collections found.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { level: 3, name: names[0] })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("discover-375.png") });
});

test("AC 1.15.5 AC 1.15.6 guest bookmark confirmation and signup intent", async ({ page }) => {
  await signOut(page);
  await stubApi(page);
  await page.goto("/collections");
  await expect(page).toHaveURL((url) => url.searchParams.get("tab") === "discover");
  const heading = page.getByRole("heading", { name: "Bookmarks saved in this browser" });
  await expect(heading).toHaveCount(0);
  await page.getByTitle("Bookmark collection").first().click();
  await expect(page.getByTitle("Remove bookmark")).toBeVisible();
  await expect(heading).toBeVisible();
  const prompt = page.getByTestId("signup-prompt");
  await expect(prompt.getByText("Sign in on this browser to add your saved collection bookmarks to your account.")).toBeVisible();
  await prompt.getByRole("link", { name: "Create a free account" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/signup" && url.searchParams.get("reason") === "keep-collection" && url.searchParams.get("returnTo") === "/collections?tab=discover");
  await expect(page.getByText("Sign in on this browser to add your saved collection bookmarks to your account.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("guest-bookmark-signup.png") });

  await page.goBack();
  await page.getByRole("button", { name: "Bookmarked", exact: true }).click();
  await expect(page.getByRole("heading", { name: names[0], exact: true })).toBeVisible();
  await expect(heading).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("guest-bookmark-saved.png") });
  await page.getByTitle("Remove bookmark").click();
  await expect(page.getByRole("heading", { name: names[0], exact: true })).toHaveCount(0);
  await expect(heading).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("guest-bookmark-removed.png") });
});
