/**
 * Favorite collections (#1017). The API is stubbed so the collection is fixed and any account call would be visible.
 * The e2e-ci web build signs in as the DevTest identity, so the test serves a copy of that one module as a signed-out
 * visitor, whose favorites live in browser storage.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const COLLECTION = {
  id: "66666666-6666-4666-8666-666666666666",
  name: "E2E Favorite Capitals",
  description: null,
  createdBy: "someone-else",
  createdAt: "2026-01-01T00:00:00Z",
  itemCount: 1,
  isPublic: true,
  isDiscoverable: true,
};

const items = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    category: "geography",
    isPrivate: false,
    question: "Which city is the capital of France?",
    correctAnswer: "Paris",
    incorrectAnswers: ["Lyon", "Nice", "Lille"],
    explanation: "",
    createdAt: "2026-01-01T00:00:00Z",
    keywords: [],
    collections: [],
  },
];

/** A fixed module: the viewer reaches the page as data, never as generated code. */
const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

async function viewAsSignedOut(page: Page): Promise<void> {
  await page.addInitScript((value) => Object.assign(window, { __qmViewer: value }), { identity: null, header: null });
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

async function stubApi(page: Page): Promise<{ accountCalls: number }> {
  const calls = { accountCalls: 0 };
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.endsWith("/api/users/me/favorite-collections")) {
      calls.accountCalls += 1;
      return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
    }
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}`)) return json(COLLECTION);
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/rating`)) return json({ count: 0, averageStars: null, myStars: null });
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/collections`)) return json({ children: [], hiddenCollectionCount: 0 });
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/topics`)) return json([]);
    if (url.pathname.endsWith("/api/items")) return json({ items, totalCount: items.length, page: 1, pageSize: 1000, totalPages: 1 });
    if (url.pathname.endsWith("/api/users/settings")) return json({ settings: {} });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return calls;
}

test.describe("Favorite collections (#1017)", () => {
  test("AC 3.15.13 a signed-out visitor favorites a collection from its page and still sees it after reload", async ({ page }) => {
    await viewAsSignedOut(page);
    const calls = await stubApi(page);
    await page.goto(`/collections/${COLLECTION.id}`);
    await expect(page.getByRole("heading", { name: COLLECTION.name }).first()).toBeVisible();

    const add = page.getByRole("button", { name: "Add to favorites", exact: true });
    const addBox = await add.boundingBox();
    expect(addBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await add.click();
    await expect(page.getByRole("button", { name: "Remove from favorites", exact: true })).toBeVisible();
    await expect(page.getByText("Added to favorites.", { exact: true })).toBeAttached();

    await page.reload();
    await expect(page.getByRole("button", { name: "Remove from favorites", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add to favorites", exact: true })).toHaveCount(0);
    const stored = await page.evaluate(() => window.localStorage.getItem("quizymode.favoriteCollections.v1"));
    expect(JSON.parse(stored ?? "null")).toEqual({ version: 1, collectionIds: [COLLECTION.id] });
    expect(calls.accountCalls).toBe(0);
  });
});
