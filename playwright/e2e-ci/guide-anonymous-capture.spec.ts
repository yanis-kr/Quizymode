import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, INTERNAL_BROWSER_STORAGE_KEY } from "../fixtures";
import { publicCaptureTest as test, preparePublicCapture, saveGuideVariant } from "../screenshots/public-capture";
import { setAnonymousCaptureTheme, setAppTheme } from "../screenshots/theme-switch";
import { writeViewportRecords } from "../../scripts/user-guide-capture-report.js";

const accountKey = "guide-test-account-collections";
const unrelatedCollection = "Unrelated photosynthesis fixture";
const palette = fs.readFileSync(new URL("../../src/Quizymode.Web/src/theme/palette.generated.css", import.meta.url), "utf8");

// A controlled capture-page fixture models saved account membership. It uses the real card selectors and theme contract.
async function serveCaptureFixture(page: Page) {
  await page.route("**/categories/geography/capitals/world**", (route) => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html data-theme="dark"><head><style>${palette}
      body { background: var(--qm-slate-50); color: var(--qm-slate-900); }
      .bg-surface { background: var(--qm-surface); padding: 24px; }
      </style></head><body><main id="root">
      <nav>Geography → Capitals → World</nav><button role="tab" aria-selected="true">List</button>
      <div class="bg-surface rounded-lg"><h3 class="text-lg">What is the capital of Belgium?</h3>
        <button title="Public keyword (click to filter)" aria-pressed="false">western-europe</button>
        <p><strong>Answer:</strong> Brussels</p><p><strong>Explanation:</strong> Brussels is Belgium's capital.</p>
        <div id="membership"></div>
      </div></main><script>
      const membership = localStorage.getItem(${JSON.stringify(accountKey)});
      // Match resolveAppliedTheme: guests always resolve dark, signed-in accounts use their preference.
      const applyPreference = () => {
        document.documentElement.dataset.theme = membership && localStorage.getItem('quizymode.theme.v1') === 'light' ? 'light' : 'dark';
      };
      applyPreference();
      if (membership) {
        const add = document.createElement('button');
        add.title = 'Add to Guide collection';
        add.textContent = '+';
        document.querySelector('#membership').append(add);
        const badge = document.createElement('button');
        badge.title = 'Collection: ' + membership + ' (click to view)';
        badge.textContent = membership;
        document.querySelector('#membership').append(badge);
      }
      document.querySelector('[aria-pressed]').onclick = function () { this.setAttribute('aria-pressed', 'true'); };
      addEventListener('storage', event => {
        if (event.key === 'quizymode.theme.v1') applyPreference();
      });
      </script></body></html>`,
  }));
}

for (const slug of ["nav-geography-capitals-world", "keyword-filter"]) {
  test(`AC 7.1.4 AC 7.1.10 ${slug} isolates account membership and captures both themes`, async ({ page, browser, baseURL }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    const signedContext = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: accountKey, value: unrelatedCollection }] }] },
    });
    try {
      await signedContext.addInitScript((key) => localStorage.setItem(key, "true"), INTERNAL_BROWSER_STORAGE_KEY);
      const signedPage = await signedContext.newPage();
      await serveCaptureFixture(signedPage);
      await signedPage.goto("/categories/geography/capitals/world");
      await expect(signedPage.getByTitle(`Collection: ${unrelatedCollection} (click to view)`)).toBeVisible();

      await serveCaptureFixture(page);
      await preparePublicCapture(page, slug, async () => {});
      await expect(page.getByRole("tab", { name: "List", selected: true })).toBeVisible();
      await expect(page.getByText("Geography → Capitals → World")).toBeVisible();
      expect(await page.evaluate((key) => localStorage.getItem(key), accountKey)).toBeNull();
      expect(await page.evaluate((key) => localStorage.getItem(key), INTERNAL_BROWSER_STORAGE_KEY)).toBe("true");
      if (slug === "keyword-filter") {
        await expect(page.locator("[aria-pressed='true']")).toHaveText("western-europe");
        await expect(page.getByText("Answer:", { exact: true })).toBeVisible();
        await expect(page.getByText("Explanation:", { exact: true })).toBeVisible();
      }
      // The guest contract ignores a stored light preference, including its storage event.
      await page.evaluate(() => {
        localStorage.setItem("quizymode.theme.v1", "light");
        dispatchEvent(new StorageEvent("storage", { key: "quizymode.theme.v1", newValue: "light" }));
      });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      const darkBackground = await page.locator(".bg-surface").evaluate((card) => getComputedStyle(card).backgroundColor);
      expect(darkBackground).not.toBe("rgb(255, 255, 255)");
      for (const viewport of ["desktop", "mobile"] as const) {
        await page.setViewportSize(viewport === "desktop" ? { width: 1280, height: 900 } : { width: 390, height: 844 });
        for (const theme of ["dark", "light"] as const) {
          await setAnonymousCaptureTheme(page, theme);
          expect(await page.evaluate(() => localStorage.getItem("quizymode.theme.v1"))).toBe("light");
          await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
          if (theme === "light") {
            await expect(page.locator(".bg-surface")).toHaveCSS("background-color", "rgb(255, 255, 255)");
          } else {
            await expect(page.locator(".bg-surface")).toHaveCSS("background-color", darkBackground);
          }
          const filename = testInfo.outputPath(`${slug}-${viewport}-${theme}.png`);
          await saveGuideVariant(page, filename, slug, theme);
          expect(fs.existsSync(filename)).toBe(true);
          await testInfo.attach(`${slug}-${viewport}-${theme}`, { path: filename, contentType: "image/png" });
        }
      }
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await preparePublicCapture(page, slug, async () => {});
      await setAnonymousCaptureTheme(page, "light");
      await expect(page.locator(".bg-surface")).toHaveCSS("background-color", "rgb(255, 255, 255)");
      expect(await page.evaluate((key) => localStorage.getItem(key), accountKey)).toBeNull();
    } finally {
      await signedContext.close();
    }
  });
}

test("AC 7.1.11 public badge rejection removes stale variants and retains authenticated example capture", async ({ page }, testInfo) => {
  await serveCaptureFixture(page);
  await page.goto("/categories/geography/capitals/world");
  await page.evaluate(({ key, collection }) => localStorage.setItem(key, collection), { key: accountKey, collection: unrelatedCollection });
  await page.reload();
  await expect(page.getByTitle(`Collection: ${unrelatedCollection} (click to view)`)).toBeVisible();
  for (const slug of ["nav-geography-capitals-world", "keyword-filter"]) {
    const themes: Record<string, { status: "failed"; error: string }> = {};
    for (const theme of ["dark", "light"] as const) {
      await setAnonymousCaptureTheme(page, theme);
      const filename = testInfo.outputPath(`${slug}-${theme}.png`);
      fs.writeFileSync(filename, "stale previous variant");
      const error = await saveGuideVariant(page, filename, slug, theme).then(() => "", (failure: Error) => failure.message);
      expect(error).toBe(`${slug}/${theme}: question collection badge is visible`);
      expect(error).not.toContain(unrelatedCollection);
      expect(fs.existsSync(filename)).toBe(false);
      themes[theme] = { status: "failed", error };
    }
    const reportRoot = testInfo.outputPath(slug);
    writeViewportRecords(reportRoot, "desktop", [{ slug, status: "failed", attempts: 3, themes }]);
    const report = fs.readFileSync(path.join(reportRoot, "failures.json"), "utf8");
    expect(report).toContain('"failed"');
    expect(report).not.toContain(unrelatedCollection);
  }
  const authenticatedFilename = testInfo.outputPath("items-collection-badges.png");
  await setAppTheme(page, "dark");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await setAppTheme(page, "light");
  await expect(page.locator(".bg-surface")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await saveGuideVariant(page, authenticatedFilename, "items-collection-badges", "light");
  expect(fs.existsSync(authenticatedFilename)).toBe(true);
  await testInfo.attach("authenticated-collection-badge", { path: authenticatedFilename, contentType: "image/png" });
});

test("#949 signed-in List capture retains Add and rejects account membership badges", async ({ page }, testInfo) => {
  const slug = "items-add-to-collection";
  await serveCaptureFixture(page);
  await page.goto("/categories/geography/capitals/world");
  await page.evaluate(({ key, collection }) => localStorage.setItem(key, collection), { key: accountKey, collection: unrelatedCollection });
  await page.reload();
  const add = page.getByTitle("Add to Guide collection");
  const badge = page.getByTitle(`Collection: ${unrelatedCollection} (click to view)`);
  await expect(add).toBeEnabled();
  await expect(badge).toBeVisible();

  for (const theme of ["dark", "light"] as const) {
    await setAppTheme(page, theme);
    const filename = testInfo.outputPath(`${slug}-${theme}.png`);
    fs.writeFileSync(filename, "stale previous variant");
    const error = await saveGuideVariant(page, filename, slug, theme).then(() => "", (failure: Error) => failure.message);
    expect(error).toBe(`${slug}/${theme}: question collection badge is visible`);
    expect(error).not.toContain(unrelatedCollection);
    expect(fs.existsSync(filename)).toBe(false);
  }

  await badge.evaluate((element) => element.remove());
  await expect(add).toBeEnabled();
  const filename = testInfo.outputPath(`${slug}-without-membership.png`);
  await saveGuideVariant(page, filename, slug, "light");
  expect(fs.existsSync(filename)).toBe(true);
});
