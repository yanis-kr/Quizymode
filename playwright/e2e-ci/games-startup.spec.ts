/**
 * Games startup collection (#1013). The API is stubbed so the configured collection is fixed: GET /games/startup names
 * it and GET /items?collectionId= serves its items. The e2e-ci web build signs in as the DevTest identity, so each test
 * serves a copy of that one module as a signed-out visitor or as an admin. Items 1-3 are a geography/flag, a funny
 * expression and an aha moment, which the five-question opening mix (#1033) always includes.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const STARTUP = { collectionId: "44444444-4444-4444-8444-444444444444", name: "E2E Starter Mix" };

const keyword = (name: string) => ({ id: `kw-${name}`, name, isPrivate: false });
/** Category and keywords per item: item 1 is a flag, 2 a funny expression, 3 an aha moment, the rest plain science, so only item 1 can fill the geography slot. */
const SLOT_TAGS: Record<number, { category: string; keywords: ReturnType<typeof keyword>[] }> = {
  1: { category: "geography", keywords: [keyword("flags"), keyword("colors")] },
  2: { category: "languages", keywords: [keyword("french"), keyword("idioms"), keyword("funny")] },
  3: { category: "trivia", keywords: [keyword("brain-teasers"), keyword("aha-moments")] },
};

const items = Array.from({ length: 8 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  category: SLOT_TAGS[index + 1]?.category ?? "science",
  isPrivate: false,
  question: `Which city is the capital of country ${index + 1}?`,
  correctAnswer: `City ${index + 1}`,
  incorrectAnswers: [`Town ${index + 1}`, `Port ${index + 1}`, `Village ${index + 1}`],
  explanation: "A short fact.",
  createdAt: "2026-01-01T00:00:00Z",
  keywords: SLOT_TAGS[index + 1]?.keywords ?? [],
  collections: [],
}));

/** A fixed module: the viewer reaches the page as data, never as generated code. */
const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

async function viewAs(page: Page, admin: boolean): Promise<void> {
  const stub = admin
    ? { identity: { userId: "ci-admin", isAdmin: true }, header: "DevTest ci-admin admin" }
    : { identity: null, header: null };
  await page.addInitScript((value) => Object.assign(window, { __qmViewer: value }), stub);
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

interface Calls {
  roster: string[];
  collectionItems: number;
  saved: unknown[];
}

async function stubApi(page: Page): Promise<Calls> {
  const calls: Calls = { roster: [], collectionItems: 0, saved: [] };
  let adminSetting: unknown = { collectionId: null, name: null, itemCount: 0, isPublic: false };
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.endsWith("/api/games/startup")) return json(STARTUP);
    if (url.pathname.endsWith("/api/games/roster")) {
      calls.roster.push(url.search);
      return json({ items, scopes: [{ scope: "", available: items.length, returned: items.length, status: "ok" }] });
    }
    if (url.pathname.endsWith("/api/items")) {
      if (url.searchParams.get("collectionId") === STARTUP.collectionId) calls.collectionItems += 1;
      return json({ items, totalCount: items.length, page: 1, pageSize: items.length, totalPages: 1 });
    }
    if (url.pathname.endsWith("/api/admin/games-startup")) {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as { collectionId: string | null };
        calls.saved.push(body);
        adminSetting = body.collectionId
          ? { collectionId: STARTUP.collectionId, name: STARTUP.name, itemCount: items.length, isPublic: true }
          : { collectionId: null, name: null, itemCount: 0, isPublic: false };
      }
      return json(adminSetting);
    }
    if (url.pathname.endsWith("/api/collections/discover")) {
      return json({
        items: [
          { id: STARTUP.collectionId, name: STARTUP.name, itemCount: items.length, createdBy: "admin", createdAt: "2026-01-01T00:00:00Z", isBookmarked: false },
          { id: "55555555-5555-4555-8555-555555555555", name: "E2E Tiny", itemCount: 2, createdBy: "admin", createdAt: "2026-01-01T00:00:00Z", isBookmarked: false },
        ],
        totalCount: 2,
      });
    }
    if (url.pathname.endsWith("/api/admin/llm-model-findings")) return json({ findings: [] });
    if (url.pathname.endsWith("/api/users/settings")) return json({ settings: {} });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return calls;
}

test.describe("Games startup collection (#1013)", () => {
  test("AC 3.20.39 a signed-out first visit to /games plays the configured collection on a 375x812 phone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await viewAs(page, false);
    const calls = await stubApi(page);
    await page.goto("/games");
    await expect(page.getByRole("link", { name: "Play Match Race" })).toBeInViewport({ ratio: 1 });
    const bar = page.getByRole("region", { name: "Game topics" });
    await expect(bar.getByText(`Starter mix: ${STARTUP.name}`)).toBeVisible();
    await expect(bar.getByRole("link", { name: "All topics" })).toHaveAttribute("href", "/games?all=1");
    expect(calls.collectionItems).toBeGreaterThan(0);
    expect(calls.roster).toEqual([]);
  });

  test("AC 3.20.47 the first five Survival questions of a startup visit include the flag, funny and aha items on a 375x812 phone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await viewAs(page, false);
    await stubApi(page);
    await page.goto("/games/survival");
    await expect(page.getByRole("region", { name: "Game topics" }).getByText(`Starter mix: ${STARTUP.name}`)).toBeVisible();

    const question = page.getByText(/^Which city is the capital of country \d+\?$/);
    const seen: number[] = [];
    for (let step = 0; step < 5; step += 1) {
      const text = (await question.textContent()) ?? "";
      const n = Number(/(\d+)\?$/.exec(text)?.[1]);
      seen.push(n);
      await page.getByRole("button", { name: new RegExp(`^City ${n}(\\s|$)`) }).click();
      // A correct answer moves on by itself after about 0.6 s.
      if (step < 4) await expect(question).not.toHaveText(text);
    }
    expect(new Set(seen).size).toBe(5);
    expect(seen).toEqual(expect.arrayContaining([1, 2, 3]));
  });

  test("AC 3.20.41 after a startup game, Choose topics saves topics and the next game starts from My topics", async ({ page }) => {
    await viewAs(page, false);
    const calls = await stubApi(page);
    await page.goto("/games/survival");
    await expect(page.getByRole("region", { name: "Game topics" }).getByText(`Starter mix: ${STARTUP.name}`)).toBeVisible();

    // Lose all three hearts: answer wrong, wait out the 300 ms click guard, continue.
    for (let miss = 0; miss < 3; miss += 1) {
      await page.getByRole("button", { name: /^(Town|Port|Village) \d+/ }).first().click();
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: /^(Next|See results)$/ }).click();
    }

    const block = page.getByRole("region", { name: "Make it yours" });
    await expect(block.getByText("Like this mix? Pick your favorite topics.")).toBeVisible();
    await expect(block.getByRole("link", { name: "Favorite collections" })).toHaveAttribute("href", "/collections");
    await block.getByRole("button", { name: "Choose topics" }).click();
    const dialog = page.getByRole("dialog", { name: "My topics" });
    await dialog.getByText("Geography", { exact: true }).click();
    await dialog.getByRole("button", { name: "Save topics" }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("link", { name: "Back to games" }).click();
    await expect(page.getByRole("region", { name: "Game topics" }).getByText("My topics: Geography")).toBeVisible();
    await expect.poll(() => calls.roster.map((search) => new URLSearchParams(search).getAll("scope"))).toContainEqual(["geography"]);
  });

  test("AC 10.5.8 the admin Games startup section works at 375x812 with 44 px targets and the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await viewAs(page, true);
    const calls = await stubApi(page);
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/admin/featured");

    const section = page.getByRole("region", { name: "Games startup" });
    await expect(section.getByText("None. First-time visitors get all topics.")).toBeVisible();
    const search = section.getByLabel("Search public collections");
    await search.focus();
    await page.keyboard.type("E2E");
    const group = section.getByRole("radiogroup", { name: "Public collections" });
    await expect(group.getByRole("radio", { name: /E2E Tiny/ })).toBeDisabled();
    await expect(group.getByText("Too few items for games")).toBeVisible();

    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(group.getByRole("radio", { name: new RegExp(STARTUP.name) })).toBeChecked();
    await page.keyboard.press("Tab");
    const save = section.getByRole("button", { name: "Set as Games startup" });
    await expect(save).toBeFocused();
    for (const target of [search, save]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press("Enter");
    await expect(section.getByRole("status")).toHaveText("Games startup saved.");
    expect(calls.saved).toEqual([{ collectionId: STARTUP.collectionId }]);

    const clear = section.getByRole("button", { name: "Clear" });
    expect((await clear.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await clear.click();
    await expect(search).toBeFocused();
    expect(await section.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  });
});
