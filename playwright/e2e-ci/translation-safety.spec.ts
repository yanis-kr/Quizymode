/**
 * SIMULATED browser translation (#1090). The simulator swaps every text node for `<font>` wrappers, as Chrome's
 * translator does, and keeps translating whatever React adds. It is not real translation, which also merges and
 * reorders nodes per sentence; that is checked by hand in real Chrome. The API is stubbed so every step is fixed.
 * Runs on Desktop Chrome and under Pixel 7 emulation.
 */
import { test, expect } from "../fixtures";
import { devices, type Page, type Route } from "@playwright/test";
import { e2eUserAgent } from "../e2eUserAgent";

type Simulated = Window & { __detached?: { node: Text; wrapper: Element; value: string | null }[] };

const item = (n: number) => ({
  id: `00000000-0000-0000-0000-00000000000${n}`,
  category: "exams",
  isPrivate: false,
  question: `Stem number ${n}?`,
  correctAnswer: `Right answer ${n}`,
  incorrectAnswers: [`Wrong answer ${n}a`, `Wrong answer ${n}b`, `Wrong answer ${n}c`],
  explanation: `Because of reason ${n}.`,
  createdAt: "2026-01-01T00:00:00Z",
  keywords: [],
  collections: [],
});

const items = [1, 2, 3, 4, 5].map(item);

// Sort It only plays when the roster has two groups of four distinct answers.
const groupedItems = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ ...item(n), groupLabel: n <= 4 ? "Alpha" : "Beta" }));

const searchResponse = (query: string) => ({
  query,
  groups: {
    categories: { results: [{ slug: "exams", name: "Exams", description: "Exams", itemCount: 5 }], hasMore: false },
    subcategories: null,
    collections: null,
    items: {
      results: [{ id: items[0].id, snippet: { text: `Stem about ${query}`, highlights: [] }, categorySlug: "exams", l1: null, l2: null }],
      hasMore: false,
    },
    mine: null,
  },
});

async function stubApi(page: Page, roster: unknown[]): Promise<void> {
  await page.route("**/*", async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    // Only API calls are stubbed; source modules under /src/ must load normally.
    if (!pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname.endsWith("/api/items")) return json({ items, totalCount: items.length, page: 1, pageSize: 100, totalPages: 1 });
    if (pathname.endsWith("/api/categories")) {
      return json({ categories: [{ category: "exams", count: items.length, description: "Exams", averageRating: null }] });
    }
    if (pathname.endsWith("/api/starter/questions")) return json({ items });
    if (pathname.endsWith("/api/daily-quiz/archive")) return json({ days: [], signedIn: true });
    if (pathname.endsWith("/api/daily-quiz")) return json({ date: "2026-12-01", items, completion: null, streak: null });
    if (pathname.endsWith("/api/users/settings")) return json({ settings: {} });
    if (pathname.endsWith("/api/games/roster")) return json({ items: roster, scopes: [] });
    if (pathname.endsWith("/api/search")) return json(searchResponse(new URL(route.request().url()).searchParams.get("q") ?? ""));
    if (/^\/api\/ratings\/[^/]+\/me$/.test(pathname)) return json(null);
    if (/^\/api\/ratings\/[^/]+$/.test(pathname)) return json({ stats: { count: 0, averageStars: null, itemId: null } });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], comments: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
}

async function installTranslator(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as Simulated & { __translate?: () => void };
    const skip = (node: Text) => !node.parentElement || node.parentElement.closest("script,style,font[data-sim],head");
    const wrap = (node: Text) => {
      if (!node.nodeValue?.trim() || skip(node)) return;
      const wrapper = document.createElement("font");
      wrapper.dataset.sim = "1";
      const inner = document.createElement("font");
      inner.textContent = `«${node.nodeValue}»`;
      wrapper.appendChild(inner);
      (scope.__detached ??= []).push({ node, wrapper, value: node.nodeValue });
      node.parentNode?.replaceChild(wrapper, node);
    };
    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) return wrap(root as Text);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const texts: Text[] = [];
      while (walker.nextNode()) texts.push(walker.currentNode as Text);
      texts.forEach(wrap);
    };
    scope.__translate = () => {
      walk(document.body);
      new MutationObserver((records) =>
        records.forEach((record) => {
          record.addedNodes.forEach(walk);
          if (record.type === "characterData") wrap(record.target as Text);
        }),
      ).observe(document.body, { childList: true, subtree: true, characterData: true });
    };
  });
}

async function open(page: Page, path: string, ready: string, roster: unknown[] = items): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await stubApi(page, roster);
  await installTranslator(page);
  await page.goto(path);
  await expect(page.getByText(ready).first()).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => (window as Simulated & { __translate: () => void }).__translate());
  return errors;
}

const screenText = async (page: Page): Promise<string> =>
  (await page.locator("body").innerText()).replace(/[«»]/g, "").replace(/\s+/g, " ");

const shows = (page: Page, text: string) => expect.poll(() => screenText(page)).toContain(text);
const hides = (page: Page, text: string) => expect.poll(() => screenText(page)).not.toContain(text);

/** No error boundary, no uncaught error, and React never wrote to a text node the translator had already replaced. */
async function expectHealthy(page: Page, errors: string[]): Promise<void> {
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(errors).toEqual([]);
  const stale = await page.evaluate(() =>
    ((window as Simulated).__detached ?? [])
      .filter((entry) => entry.wrapper.isConnected && entry.node.nodeValue !== entry.value)
      .map((entry) => `${entry.value} => ${entry.node.nodeValue}`),
  );
  expect(stale).toEqual([]);
}

// The device profile without defaultBrowserType, which cannot change inside a describe block.
const { defaultBrowserType: _browser, ...pixel } = devices["Pixel 7"];

for (const profile of ["Desktop Chrome", "Pixel 7"] as const) {
  test.describe(`SIMULATED browser translation (#1090), ${profile}`, () => {
    if (profile === "Pixel 7") test.use({ ...pixel, userAgent: e2eUserAgent(devices["Pixel 7"]) });

    test.beforeEach(() => test.setTimeout(60_000));

    test("AC 19.1.1 @e2e category list: Show answers turns on and off", async ({ page }) => {
      const errors = await open(page, "/categories/exams?view=items", "Stem number 1?");
      const toggle = page.getByRole("button", { name: /Show answers/ });
      for (const pressed of ["true", "false", "true"]) {
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-pressed", pressed);
        await expectHealthy(page, errors);
      }
      await shows(page, "Right answer 1");
    });

    for (const mode of ["quiz", "learn", "explore"]) {
      test(`AC 19.1.2 @e2e ${mode}: the next item replaces the question and the position`, async ({ page }) => {
        const errors = await open(page, `/${mode}/exams`, "Stem number");
        // The order can be shuffled, so read which item is showing.
        const current = async () => Number(/Stem number (\d)\?/.exec(await screenText(page))?.[1]);
        for (let position = 1; position <= 3; position += 1) {
          const shown = await current();
          await shows(page, `${position} of 5`);
          if (mode !== "explore") {
            await page.getByRole("button", { name: new RegExp(`Right answer ${shown}`) }).click();
          }
          await expectHealthy(page, errors);
          if (position === 3) break;
          await page.getByRole("button", { name: /Next|Continue/ }).first().click();
          await hides(page, `Stem number ${shown}?`);
          await hides(page, `Right answer ${shown}`);
          await expect.poll(current).toBeGreaterThan(0);
        }
        await expectHealthy(page, errors);
      });
    }

    test("AC 19.1.1 AC 19.1.3 @e2e Swipe Blitz: the card and score keep up after misses", async ({ page }) => {
      const errors = await open(page, "/games/swipe-blitz/exams", "Answer?");
      const card = page.locator("[role=group][aria-labelledby]");
      let score = 0;
      for (let pick = 0; pick < 6; pick += 1) {
        const text = (await card.innerText()).replace(/[«»]/g, "");
        const question = Number(/Stem number (\d)\?/.exec(text)?.[1]);
        const offeredIsRight = text.includes(`Right answer ${question}`);
        // Miss every other card so the reveal runs; the rest are answered correctly so the score moves.
        const miss = pick % 2 === 0;
        const press = offeredIsRight === miss ? "ArrowLeft" : "ArrowRight";
        await page.locator(`button[aria-keyshortcuts="${press}"]`).click();
        if (miss) await expect.poll(() => card.innerText()).toContain("Answer:");
        else score += 1;
        await expect.poll(async () => (await card.innerText()).replace(/[«»]/g, ""), { timeout: 10_000 }).not.toContain(`Stem number ${question}?`);
        await expectHealthy(page, errors);
        // Scoring is per correct pick; the visible number must be the current one.
        await expect
          .poll(async () => (await page.locator('[aria-label^="Score "]').innerText()).replace(/[«»]/g, ""))
          .toBe(await page.locator('[aria-label^="Score "]').getAttribute("aria-label"));
      }
      expect(score).toBeGreaterThan(0);
    });

    test("AC 19.1.1 @e2e flashcards: the Added to Review message clears without crashing", async ({ page }) => {
      const errors = await open(page, "/explore/exams", "Stem number");
      await page.getByRole("button", { name: "Show answer and explanation" }).click();
      await page.getByRole("button", { name: /Still learning/ }).click();
      await shows(page, "Added to Review");
      await expectHealthy(page, errors);
      await expect.poll(() => screenText(page), { timeout: 8_000 }).not.toContain("Added to Review");
      await expectHealthy(page, errors);
    });

    test("AC 19.1.3 @e2e Match Race: the matched counter keeps up", async ({ page }) => {
      const errors = await open(page, "/games/match-race/exams", "Stem number");
      const tile = (text: string) => page.getByRole("button", { name: text });
      const first = Number(/Stem number (\d)\?/.exec(await screenText(page))?.[1]);
      await shows(page, "0 / ");
      await tile(`Stem number ${first}?`).click();
      await tile(`Right answer ${first}`).click();
      await shows(page, "1 / ");
      await expectHealthy(page, errors);
    });

    for (const path of ["/start", "/daily"]) {
      test(`AC 19.1.2 AC 19.1.3 @e2e ${path}: the score and position stay current`, async ({ page }) => {
        const errors = await open(page, path, "Stem number 1?");
        await shows(page, "0 correct · 0 answered");
        for (let n = 1; n <= 3; n += 1) {
          await shows(page, `Question ${n} of 5`);
          await page.getByRole("button", { name: new RegExp(`Right answer ${n}`) }).click();
          await shows(page, `${n} correct · ${n} answered`);
          await expectHealthy(page, errors);
          await page.getByRole("button", { name: /Next|Continue/ }).first().click();
          await hides(page, `Stem number ${n}?`);
          await shows(page, `Stem number ${n + 1}?`);
        }
        await expectHealthy(page, errors);
      });
    }

    // #1091: every main public route is translated as it loads, then used where it has something to update.
    const routes: { path: string; ready: string; roster?: unknown[]; act?: (page: Page) => Promise<void> }[] = [
      { path: "/", ready: "Quizymode" },
      { path: "/categories", ready: "Exams" },
      {
        path: "/search?q=Stem",
        ready: "Stem about Stem",
        act: async (page) => {
          await page.getByRole("main").getByPlaceholder(/Search topics/).fill("Other");
          await page.getByRole("main").getByPlaceholder(/Search topics/).press("Enter");
          await shows(page, "Stem about Other");
          await hides(page, "Stem about Stem");
        },
      },
      { path: "/collections", ready: "Your collections, bookmarks" },
      { path: "/games/exams", ready: "Swipe Blitz" },
      { path: "/games/swipe-blitz/exams", ready: "Answer?", act: (page) => page.keyboard.press("ArrowRight") },
      {
        path: "/games/match-race/exams",
        ready: "Stem number",
        act: async (page) => {
          // A phone shows fewer pairs per board, so take whichever stem is on it.
          const first = Number(/Stem number (\d)\?/.exec(await screenText(page))?.[1]);
          await page.getByRole("button", { name: `Stem number ${first}?` }).click();
          await page.getByRole("button", { name: `Right answer ${first}` }).click();
        },
      },
      { path: "/games/survival/exams", ready: "Stem number", act: (page) => page.getByRole("button", { name: /(Right|Wrong) answer/ }).first().click() },
      { path: "/games/bucket-drop/exams", ready: "Stem number", act: (page) => page.keyboard.press("1") },
      { path: "/games/sort-it/exams", ready: "Alpha", roster: groupedItems, act: (page) => page.keyboard.press("1") },
      { path: "/start", ready: "Stem number 1?", act: (page) => page.getByRole("button", { name: /Right answer 1/ }).click() },
      { path: "/daily", ready: "Stem number 1?", act: (page) => page.getByRole("button", { name: /Right answer 1/ }).click() },
    ];
    for (const route of routes) {
      test(`AC 19.1.7 @e2e translated ${route.path} stays current and does not crash`, async ({ page }) => {
        const errors = await open(page, route.path, route.ready, route.roster);
        await expectHealthy(page, errors);
        if (route.act) {
          await route.act(page);
          // Let timed reveals and refetches finish before reading the result.
          await page.waitForTimeout(1_500);
          await expectHealthy(page, errors);
        }
      });
    }
  });
}
