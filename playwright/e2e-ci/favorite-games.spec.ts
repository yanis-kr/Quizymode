/**
 * Games from saved topics plus favorite collections (#1018). The API is stubbed: GET /games/roster answers with the
 * topic's items, plus the favorite collection's items and its named scope when the request carries `collection`. The
 * e2e-ci web build signs in as the DevTest identity, so the test serves a copy of that one module as a signed-out
 * visitor, whose topics and favorites live in browser storage.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const COLLECTION = {
  id: "99999999-9999-4999-8999-999999999999",
  name: "E2E Favorite Rivers",
  description: null,
  createdBy: "someone-else",
  createdAt: "2026-01-01T00:00:00Z",
  itemCount: 2,
  isPublic: true,
  isDiscoverable: true,
};

function item(n: number, question: string, answer: string) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    category: "geography",
    isPrivate: false,
    question,
    correctAnswer: answer,
    incorrectAnswers: ["Wrong one", "Wrong two", "Wrong three"],
    explanation: "",
    createdAt: "2026-01-01T00:00:00Z",
    keywords: [],
    collections: [],
  };
}

const topicItems = [item(1, "Capital of France?", "Paris"), item(2, "Capital of Spain?", "Madrid"), item(3, "Capital of Peru?", "Lima")];
const collectionItems = [item(11, "Longest river in Egypt?", "Nile"), item(12, "River through Vienna?", "Danube")];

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

async function stubApi(page: Page): Promise<{ roster: URLSearchParams[] }> {
  const calls = { roster: [] as URLSearchParams[] };
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.endsWith("/api/games/roster")) {
      calls.roster.push(url.searchParams);
      const topicScope = { scope: "geography", available: topicItems.length, returned: topicItems.length, status: "ok", excludedPictures: 0, collectionId: null, collectionName: null };
      if (!url.searchParams.getAll("collection").includes(COLLECTION.id)) return json({ items: topicItems, scopes: [topicScope] });
      const collectionScope = { scope: COLLECTION.id, available: 2, returned: 2, status: "ok", excludedPictures: 0, collectionId: COLLECTION.id, collectionName: COLLECTION.name };
      return json({ items: [...topicItems, ...collectionItems], scopes: [topicScope, collectionScope] });
    }
    if (url.pathname.endsWith("/api/games/startup/questions")) return json({ collectionId: null, name: null, items: [] });
    if (url.pathname.endsWith("/api/users/me/favorite-collections")) return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}`)) return json(COLLECTION);
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/rating`)) return json({ count: 0, averageStars: null, myStars: null });
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/collections`)) return json({ children: [], hiddenCollectionCount: 0 });
    if (url.pathname.endsWith(`/api/collections/${COLLECTION.id}/topics`)) return json([]);
    if (url.pathname.endsWith("/api/items")) return json({ items: collectionItems, totalCount: 2, page: 1, pageSize: 1000, totalPages: 1 });
    if (url.pathname.endsWith("/api/users/settings")) return json({ settings: {} });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return calls;
}

test.describe("Games from saved topics plus favorite collections (#1018)", () => {
  test("AC 3.20.42 a visitor with a saved topic and a favorite collection plays both, and removing the collection returns to topics only", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await viewAsSignedOut(page);
    const calls = await stubApi(page);
    await page.goto(`/collections/${COLLECTION.id}`);
    await page.evaluate((id) => {
      window.localStorage.setItem("quizymode.interests.v2", JSON.stringify({ version: 2, categories: ["geography"] }));
      window.localStorage.setItem("quizymode.favoriteCollections.v1", JSON.stringify({ version: 1, collectionIds: [id] }));
    }, COLLECTION.id);

    await page.goto("/games/match-race");
    const bar = page.getByRole("region", { name: "Game topics" });
    await expect(bar.getByText(`My favorites: Geography, ${COLLECTION.name}`, { exact: true })).toBeVisible();
    for (const entry of [...topicItems, ...collectionItems]) await expect(page.getByText(entry.question, { exact: true })).toBeVisible();
    expect(calls.roster).toHaveLength(1);
    expect(calls.roster[0].getAll("scope")).toEqual(["geography"]);
    expect(calls.roster[0].getAll("collection")).toEqual([COLLECTION.id]);

    await page.goto(`/collections/${COLLECTION.id}`);
    await page.getByRole("button", { name: "Remove from favorites", exact: true }).click();
    await expect(page.getByRole("button", { name: "Add to favorites", exact: true })).toBeVisible();

    await page.goto("/games/match-race");
    await expect(page.getByRole("region", { name: "Game topics" }).getByText("My topics: Geography", { exact: true })).toBeVisible();
    await expect(page.getByText(topicItems[0].question, { exact: true })).toBeVisible();
    await expect(page.getByText(collectionItems[0].question, { exact: true })).toHaveCount(0);
    const last = calls.roster[calls.roster.length - 1];
    expect(last.getAll("scope")).toEqual(["geography"]);
    expect(last.has("collection")).toBe(false);
  });
});
