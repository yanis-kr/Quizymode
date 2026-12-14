/**
 * Admin Starter Quiz (#1083, release 1). The API is stubbed so the slots are fixed and no shared CI slot is changed:
 * the stub keeps the slot assignments and the admin's collections in memory. The e2e-ci web build signs in as the
 * DevTest identity, so each test serves a copy of that one module as an admin or a non-admin.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

/** A fixed module: the viewer reaches the page as data, never as generated code. */
const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

async function viewAs(page: Page, isAdmin: boolean): Promise<void> {
  const userId = isAdmin ? "ci-admin" : "ci-user";
  const stub = { identity: { userId, isAdmin }, header: `DevTest ${userId}${isAdmin ? " admin" : ""}` };
  await page.addInitScript((value) => Object.assign(window, { __qmViewer: value }), stub);
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

const collectionId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const PLAIN_ID = collectionId(99);

interface StubCollection {
  id: string;
  name: string;
  isPublic: boolean;
}

interface Stub {
  adminCalls: string[];
  creates: unknown[];
  assignments: { slot: number; collectionId: string | null }[];
}

/** Slots 1, 3, 4 and 5 are assigned; slot 2 starts empty. */
async function stubApi(page: Page): Promise<Stub> {
  const calls: Stub = { adminCalls: [], creates: [], assignments: [] };
  const collections: StubCollection[] = [
    ...[1, 3, 4, 5].map((n) => ({ id: collectionId(n), name: `Slot set ${n}`, isPublic: false })),
    { id: PLAIN_ID, name: "Plain study set with a fairly long name to wrap on a phone", isPublic: false },
  ];
  const slots = new Map<number, string>([1, 3, 4, 5].map((n) => [n, collectionId(n)]));

  const card = (c: StubCollection) => ({
    id: c.id,
    name: c.name,
    description: null,
    createdBy: "ci-admin",
    createdAt: "2026-01-01T00:00:00Z",
    itemCount: 0,
    memberCount: 0,
    isPublic: c.isPublic,
    isDiscoverable: false,
  });

  const quiz = () => {
    const rows = [1, 2, 3, 4, 5].map((slot) => {
      const id = slots.get(slot) ?? null;
      const found = collections.find((c) => c.id === id);
      // The collection the page creates has no questions yet.
      const eligible = found && found.id !== collectionId(2) ? 4 : 0;
      return {
        slot,
        collectionId: id,
        collectionName: found?.name ?? null,
        isOwnedByCaller: !!found,
        itemCount: eligible ? 5 : 0,
        eligibleCount: eligible,
        warnings: !found
          ? []
          : eligible
            ? [{ code: "ineligibleItems", message: "1 of 5 questions cannot be shown." }]
            : [{ code: "empty", message: "The collection has no questions." }],
      };
    });
    const failing = rows.find((r) => r.eligibleCount === 0);
    return {
      slots: rows,
      preview: failing
        ? null
        : rows.map((r) => ({ id: `item-${r.slot}`, question: `Preview question ${r.slot}`, correctAnswer: `Answer ${r.slot}` })),
      failingSlot: failing?.slot ?? null,
    };
  };

  await page.route("**/*", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const path = url.pathname.slice("/api".length);
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.startsWith("/admin/starter-quiz")) {
      calls.adminCalls.push(`${request.method()} ${path}`);
      if (request.method() === "PUT") {
        const slot = Number(path.split("/").pop());
        const body = request.postDataJSON() as { collectionId: string | null };
        calls.assignments.push({ slot, collectionId: body.collectionId });
        if (body.collectionId) slots.set(slot, body.collectionId);
        else slots.delete(slot);
      }
      return json(quiz());
    }
    if (path === "/collections") {
      if (request.method() === "POST") {
        const body = request.postDataJSON() as { name: string; isPublic: boolean };
        calls.creates.push(body);
        const created = { id: collectionId(2), name: body.name, isPublic: body.isPublic };
        collections.push(created);
        // Slow enough that a second click lands while the first request is still running.
        await new Promise((resolve) => setTimeout(resolve, 300));
        return json(card(created), 201);
      }
      return json({ collections: collections.map(card) });
    }
    const detail = /^\/collections\/([0-9a-f-]+)(\/[a-z]+)?$/.exec(path);
    const found = detail && collections.find((c) => c.id === detail[1]);
    if (found) {
      if (!detail[2]) return json(card(found));
      if (detail[2] === "/rating") return json({ count: 0, averageStars: null, myStars: null });
      if (detail[2] === "/bookmarks") return json({ bookmarkedBy: [] });
      if (detail[2] === "/collections") return json({ children: [], hiddenCollectionCount: 0 });
      if (detail[2] === "/topics") return json([]);
    }
    // The dashboard panels are not under test: a refusal leaves them in their error state.
    if (path.startsWith("/admin/")) return json({}, 404);
    if (path === "/users/me") return json({ id: "ci-admin", name: "ci-admin", email: "ci-admin@example.test", createdAt: "2026-01-01T00:00:00Z", isAdmin: true });
    if (path === "/users/settings") return json({ settings: {} });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], findings: [], newCount: 0, totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return calls;
}

const row = (page: Page, n: number) => page.getByRole("region", { name: `Starter Question ${n}`, exact: true });

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Starter Quiz admin (#1083)", () => {
  test.describe.configure({ timeout: 60_000 });

  test("AC 18.2.1 the Admin Dashboard shows the Starter Quiz card first, with readiness, and opens the page", async ({ page }) => {
    await viewAs(page, true);
    await stubApi(page);
    await page.goto("/admin", { timeout: 30_000 });

    const card = page.getByRole("link", { name: /^Starter Quiz/ });
    await expect(card.getByText("1 needs attention")).toBeVisible({ timeout: 30_000 });
    const firstLink = page.locator('main a[href^="/admin/"]').first();
    await expect(firstLink).toHaveAttribute("href", "/admin/starter-quiz");

    await card.click();
    await expect(page).toHaveURL(/\/admin\/starter-quiz$/);
    await expect(page.getByRole("heading", { level: 1, name: "Starter Quiz" })).toBeVisible();
  });

  test("AC 18.2.1 a non-admin cannot reach the Starter Quiz page and never calls its API", async ({ page }) => {
    await viewAs(page, false);
    const calls = await stubApi(page);
    await page.goto("/admin/starter-quiz", { timeout: 30_000 });

    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
    await page.goto("/collections", { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Slot set 1" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Starter Question \d$/)).toHaveCount(0);
    expect(calls.adminCalls).toEqual([]);
  });

  for (const viewport of [
    { name: "375 px", width: 375, height: 812 },
    { name: "desktop", width: 1280, height: 900 },
  ]) {
    test(`AC 18.2.2 five numbered slots with counts, warnings and preview at ${viewport.name}; Manage questions opens the collection`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await viewAs(page, true);
      await stubApi(page);
      await page.goto("/admin/starter-quiz", { timeout: 30_000 });

      for (const n of [1, 2, 3, 4, 5]) await expect(row(page, n)).toBeVisible({ timeout: 30_000 });
      await expect(row(page, 1).getByText("5 total, 4 eligible")).toBeVisible();
      await expect(row(page, 1).getByText("1 of 5 questions cannot be shown.")).toBeVisible();
      await expect(page.getByText("No preview: Starter Question 2 has no question available.")).toBeVisible();
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      const shot = test.info().outputPath(`starter-quiz-${viewport.width}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      await test.info().attach(`starter-quiz-${viewport.width}`, { path: shot, contentType: "image/png" });

      await row(page, 1).getByRole("link", { name: "Manage questions" }).click();
      await expect(page).toHaveURL(new RegExp(`/collections/${collectionId(1)}$`));
      await expect(page.getByRole("link", { name: "Back to Starter Quiz" })).toBeVisible({ timeout: 30_000 });
    });
  }

  test("AC 18.2.3 Change assigns another own private collection and the preview lists five questions", async ({ page }) => {
    await viewAs(page, true);
    const calls = await stubApi(page);
    await page.goto("/admin/starter-quiz", { timeout: 30_000 });

    await row(page, 2).getByRole("button", { name: "Change" }).click({ timeout: 30_000 });
    await row(page, 2).getByLabel("Collection for Starter Question 2").selectOption(PLAIN_ID);
    await row(page, 2).getByRole("button", { name: "Assign" }).click();

    await expect(row(page, 2).getByText("Plain study set", { exact: false })).toBeVisible();
    expect(calls.assignments).toEqual([{ slot: 2, collectionId: PLAIN_ID }]);
    // With every slot filled the preview replaces the failing-slot note.
    const preview = page.getByRole("region", { name: "Preview" });
    await expect(preview.getByRole("listitem")).toHaveCount(5);
    await expect(preview.getByRole("listitem").nth(4)).toContainText("5. Preview question 5");
  });

  test("AC 18.2.3 Create collection fills an empty slot with a private collection, once for a double click", async ({ page }) => {
    await viewAs(page, true);
    const calls = await stubApi(page);
    await page.goto("/admin/starter-quiz", { timeout: 30_000 });

    await row(page, 2).getByRole("button", { name: "Create collection" }).dblclick({ timeout: 30_000 });

    await expect(row(page, 2).getByRole("link", { name: "Manage questions" })).toBeVisible();
    expect(calls.creates).toEqual([{ name: "Starter Question 2", isPublic: false, isDiscoverable: false }]);
    expect(calls.assignments).toEqual([{ slot: 2, collectionId: collectionId(2) }]);
  });

  test("AC 18.2.4 a slot collection is badged in the owner's list and page with publish and delete off", async ({ page }) => {
    await viewAs(page, true);
    await stubApi(page);
    await page.goto("/collections", { timeout: 30_000 });

    await expect(page.getByText("Starter Question 1", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Starter Question \d$/)).toHaveCount(4);
    const deletes = page.getByRole("button", { name: "Delete collection" });
    await expect(deletes).toHaveCount(5);
    await expect(deletes.nth(0)).toBeDisabled();
    await expect(deletes.nth(4)).toBeEnabled();

    await page.goto(`/collections/${collectionId(1)}`, { timeout: 30_000 });
    await expect(page.getByText("Starter Question 1", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("switch", { name: "Anyone with the link can view" })).toBeDisabled();
    await expect(page.getByText(/must stay private and cannot be deleted/)).toBeVisible();
    await page.getByRole("link", { name: "Back to Starter Quiz" }).click();
    await expect(page).toHaveURL(/\/admin\/starter-quiz$/);

    await page.goto(`/collections/${PLAIN_ID}`, { timeout: 30_000 });
    await expect(page.getByRole("switch", { name: "Anyone with the link can view" })).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByText(/^Starter Question \d$/)).toHaveCount(0);
  });
});
