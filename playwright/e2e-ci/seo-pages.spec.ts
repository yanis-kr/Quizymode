/**
 * Static pages of the promoted scopes (#723, AC5): the production build under the production Content-Security-Policy,
 * with addresses routed through the CloudFront rewrite Function and the API stubbed. Needs a built `dist`.
 */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { BUILT_APP_ORIGIN, readCspViolations, serveBuiltApp, watchCspViolations } from "../../scripts/infra/built-app-csp.mjs";
import { buildCsp, parseEnv } from "../../scripts/infra/web-security-headers.mjs";
import { expect, test } from "../fixtures";

const web = path.resolve("src/Quizymode.Web");
const distDir = path.join(web, "dist");
const scopes: { scope: string; h1: string }[] = JSON.parse(
  fs.readFileSync(path.join(web, "seo", "promoted-scopes.json"), "utf8"),
);
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];
const HEAD_TAGS: [string, string | null][] = [
  ["head title", null],
  ['head meta[name="description"]', "content"],
  ['head link[rel="canonical"]', "href"],
  ['head meta[property="og:title"]', "content"],
  ['head meta[property="og:description"]', "content"],
  ['head meta[property="og:url"]', "content"],
  ['head meta[name="twitter:title"]', "content"],
  ['head meta[name="twitter:description"]', "content"],
  ['head meta[name="twitter:url"]', "content"],
];

/** The static page's BreadcrumbList block. */
const BREADCRUMB = "head script[data-static-ld]";

/** The count the static page shows, so the stubbed API reports the same one. */
function staticCount(scope: string): number {
  const html = fs.readFileSync(path.join(distDir, "categories", scope, "index.html"), "utf8");
  return Number(/>(\d+) questions<\/p>/.exec(html)?.[1]);
}

function stubApi(scope: string, count: number) {
  const [, l1, l2] = scope.split("/");
  return (url: URL): unknown => {
    const { pathname } = url;
    if (pathname.endsWith("/categories")) {
      return { categories: [{ category: "Exams", count: 900, description: "Certification exam practice", averageRating: null }] };
    }
    if (pathname.endsWith("/items")) {
      const item = {
        id: "22222222-2222-2222-2222-222222222222",
        category: "Exams",
        isPrivate: false,
        question: "Stubbed question?",
        correctAnswer: "Yes",
        incorrectAnswers: ["No"],
        explanation: "Stub.",
        createdAt: "2026-01-01T00:00:00Z",
        keywords: [],
        collections: [],
      };
      return { items: [item], totalCount: count, page: 1, pageSize: 10, totalPages: Math.ceil(count / 10) };
    }
    if (pathname.endsWith("/keywords/descriptions")) {
      return {
        keywords: [
          { name: l1, description: "Certifications" },
          { name: l2, description: "Exam topic" },
        ],
      };
    }
    if (pathname.endsWith("/keywords/item-tags")) return { names: [] };
    if (pathname.endsWith("/keywords")) return { keywords: [] };
    if (pathname.endsWith("/featured")) return { sets: [], collections: [] };
    if (pathname.endsWith("/games/roster")) return { items: [], scopes: [] };
    if (pathname.endsWith("/users/settings")) return { settings: {} };
    if (/\/ratings\/[^/]+$/.test(pathname)) return { stats: { count: 0, averageStars: null, itemId: null } };
    if (pathname.endsWith("/comments")) return { comments: [], totalCount: 0 };
    return {};
  };
}

async function readHead(page: Page): Promise<string[][]> {
  return Promise.all(
    HEAD_TAGS.map(([selector, attribute]) =>
      page.locator(selector).evaluateAll(
        (nodes, name) => nodes.map((node) => (name ? node.getAttribute(name) : node.textContent) ?? ""),
        attribute,
      ),
    ),
  );
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const { scope, h1 } of scopes) {
  for (const viewport of VIEWPORTS) {
    test(`AC 5.2.36 AC5 #723 the app takes over the static page of ${scope} at ${viewport.width}px without moving the heading`, async ({
      page,
      browser,
    }) => {
      const index = path.join(distDir, "index.html");
      expect(fs.existsSync(index), "build the web app first: npm run build --prefix src/Quizymode.Web").toBe(true);
      const csp = buildCsp({
        html: fs.readFileSync(index, "utf8"),
        env: parseEnv(fs.readFileSync(path.join(web, ".env.production"), "utf8")),
      });
      const count = staticCount(scope);
      const address = `${BUILT_APP_ORIGIN}/categories/${scope}`;
      const serve = { distDir, csp, api: stubApi(scope, count) };

      const staticContext = await browser.newContext({ javaScriptEnabled: false, viewport });
      const staticPage = await staticContext.newPage();
      await serveBuiltApp(staticPage, serve);
      await staticPage.goto(address, { waitUntil: "networkidle", timeout: 30_000 });
      await expect(staticPage.locator("[data-static-landing]")).toHaveCount(1);
      await expect(staticPage.locator("h1")).toHaveText([h1]);
      await expect(staticPage.locator("article")).toHaveCount(10);
      const staticTop = (await staticPage.locator("h1").boundingBox())!.y;
      const staticHead = await readHead(staticPage);
      expect(staticHead.map((values) => values.length)).toEqual(HEAD_TAGS.map(() => 1));
      expect(await overflow(staticPage)).toBeLessThanOrEqual(0);
      await test.info().attach("static", { body: await staticPage.screenshot(), contentType: "image/png" });
      await staticContext.close();

      await page.setViewportSize(viewport);
      await serveBuiltApp(page, serve);
      await watchCspViolations(page);
      // Without the trailing slash and with it, the same page is served.
      await page.goto(`${address}/`, { waitUntil: "domcontentloaded" });
      await page.goto(address, { waitUntil: "networkidle", timeout: 30_000 });

      const header = page.getByTestId("scope-landing-header");
      await expect(header.getByText(`${count} questions`)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("[data-static-landing]")).toHaveCount(0);
      await expect(page.getByText("Sample questions")).toHaveCount(0);
      await expect(page.locator("h1")).toHaveText([h1]);
      await expect.poll(() => readHead(page)).toEqual(staticHead);
      await expect(page.locator(BREADCRUMB)).toHaveCount(1);

      const loaded = await page.evaluate(async () => {
        await document.fonts.ready;
        return { scrollY: window.scrollY, top: document.querySelector("h1")!.getBoundingClientRect().top };
      });
      expect(loaded.scrollY).toBe(0);
      test.info().annotations.push({ type: "h1-top", description: `static ${staticTop}, app ${loaded.top}` });
      console.log(`${scope} ${viewport.width}px h1 top: static ${staticTop}, app ${loaded.top}`);
      expect(Math.abs(loaded.top - staticTop)).toBeLessThanOrEqual(24);
      expect(await readCspViolations(page)).toEqual([]);
      await test.info().attach("app", { body: await page.screenshot(), contentType: "image/png" });
    });
  }
}

test("AC 5.2.36 AC5 #723 a route without its own head tags gets the app defaults after a promoted page, and back gives no duplicates", async ({
  page,
}) => {
  const index = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const appDefault = (pattern: RegExp) => pattern.exec(index)![1].replaceAll("&amp;", "&");
  const appTitle = appDefault(/<title>([^<]*)<\/title>/);
  const appDescription = appDefault(/<meta name="description" content="([^"]*)"/);
  const { scope, h1 } = scopes[0];
  const csp = buildCsp({ html: index, env: parseEnv(fs.readFileSync(path.join(web, ".env.production"), "utf8")) });
  await page.setViewportSize({ width: 1280, height: 800 });
  await serveBuiltApp(page, { distDir, csp, api: stubApi(scope, staticCount(scope)) });
  await page.goto(`${BUILT_APP_ORIGIN}/categories/${scope}`, { waitUntil: "networkidle", timeout: 30_000 });
  await expect(page.getByTestId("scope-landing-header")).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await readHead(page))[0]).toHaveLength(1);
  const promotedHead = await readHead(page);
  expect(promotedHead.map((values) => values.length)).toEqual(HEAD_TAGS.map(() => 1));
  await expect(page.locator(BREADCRUMB)).toHaveCount(1);

  await page.locator("nav").getByRole("link", { name: "Games", exact: true }).first().click();
  await expect(page).toHaveURL(/\/games$/);
  await expect(page.locator(BREADCRUMB)).toHaveCount(0);
  await expect(page.locator("head title")).toHaveCount(1);
  await expect(page).toHaveTitle(appTitle);
  await expect(page.locator('head meta[name="description"]')).toHaveCount(1);
  await expect(page.locator('head meta[name="description"]')).toHaveAttribute("content", appDescription);

  await page.goBack();
  await expect(page.locator("h1")).toHaveText([h1]);
  await expect.poll(() => readHead(page)).toEqual(promotedHead);
});

test("AC 5.2.72 a page served from the app shell holds one title and one description after load", async ({ page }) => {
  const index = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const csp = buildCsp({ html: index, env: parseEnv(fs.readFileSync(path.join(web, ".env.production"), "utf8")) });
  const { scope } = scopes[0];
  await serveBuiltApp(page, { distDir, csp, api: stubApi(scope, staticCount(scope)) });
  await page.goto(`${BUILT_APP_ORIGIN}/about`, { waitUntil: "networkidle", timeout: 30_000 });
  await expect(page).toHaveTitle(/^About Quizymode/);
  await expect(page.locator("head title")).toHaveCount(1);
  await expect(page.locator('head meta[name="description"]')).toHaveCount(1);
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", "https://www.quizymode.com/about");
});
