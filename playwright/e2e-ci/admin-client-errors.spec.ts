/**
 * Admin Client errors classification (#1092). The API is stubbed so the reports are fixed: the stub applies the
 * origin, impact and translated parameters itself. The e2e-ci web build signs in as the DevTest identity, so each
 * test serves a copy of that one module as an admin.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

async function viewAsAdmin(page: Page): Promise<void> {
  const stub = { identity: { userId: "ci-admin", isAdmin: true }, header: "DevTest ci-admin admin" };
  await page.addInitScript((value) => Object.assign(window, { __qmViewer: value }), stub);
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

const GROUPS = [
  { name: "TypeError", message: "app crashed", origin: "app", source: "boundary", translated: true },
  { name: "ResourceLoadError", message: "Failed to load stylesheet https://www.gstatic.com/translate_http/static/css/translateelement.css", origin: "third-party", source: "window", translated: false },
  { name: "Error", message: "older client report", origin: "unknown", source: "promise", translated: null },
];

function group(report: (typeof GROUPS)[number], index: number) {
  return {
    fingerprint: String(index).repeat(32),
    errorName: report.name,
    message: report.message,
    source: report.source,
    count: 1,
    sessions: 1,
    firstSeenUtc: "2026-12-14T10:00:00Z",
    lastSeenUtc: "2026-12-14T11:00:00Z",
    isNew: true,
    latestAppVersion: "3.250.0",
    topPaths: [{ value: "/categories", count: 1 }],
    browsers: [{ value: "Chrome", count: 1 }],
    devices: [{ value: "mobile", count: 1 }],
    sampleStack: null,
    sampleComponentStack: null,
    sampleSessionId: `session-${index}`,
    origins: [{ value: report.origin, count: 1 }],
    crashReports: report.source === "boundary" ? 1 : 0,
    translatedReports: report.translated ? 1 : 0,
  };
}

async function stubApi(page: Page): Promise<URLSearchParams[]> {
  const queries: URLSearchParams[] = [];

  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const path = url.pathname.slice("/api".length);
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

    if (path === "/admin/client-errors") {
      queries.push(url.searchParams);
      const origin = url.searchParams.get("origin");
      const impact = url.searchParams.get("impact");
      const translated = url.searchParams.get("translated");
      const groups = GROUPS.map((report, index) => ({ report, card: group(report, index + 1) }))
        .filter(({ report }) => !origin || report.origin === origin)
        .filter(({ report }) => !impact || (report.source === "boundary") === (impact === "crash"))
        .filter(({ report }) => !translated || report.translated === (translated === "true"))
        .map(({ card }) => card);
      return json({
        windowStartUtc: "2026-12-07T00:00:00Z",
        windowEndUtc: "2026-12-14T00:00:00Z",
        totalReports: groups.length,
        totalGroups: groups.length,
        newGroups: groups.length,
        botReports: 0,
        botsExcluded: true,
        internalSessions: 0,
        internalExcluded: true,
        truncated: false,
        appVersions: ["3.250.0"],
        crashReports: groups.reduce((total, item) => total + item.crashReports, 0),
        groups,
      });
    }
    if (path === "/users/me") return json({ id: "ci-admin", name: "ci-admin", email: "ci-admin@example.test", createdAt: "2026-01-01T00:00:00Z", isAdmin: true });
    if (path === "/users/settings") return json({ settings: {} });
    return json({ settings: {}, keywords: [], names: [], sets: [], collections: [], items: [], categories: [], findings: [], newCount: 0, totalCount: 0, page: 1, pageSize: 20, totalPages: 0 });
  });
  return queries;
}

const cards = (page: Page) => page.getByTestId("client-error-group");
const filter = (page: Page, name: "Origin" | "Impact" | "Translation") =>
  page.getByRole("combobox", { name: new RegExp(`^${name}`) });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Client errors admin (#1092)", () => {
  test.describe.configure({ timeout: 60_000 });

  test("AC 5.6.11 origin and impact filters send their parameters and change the cards", async ({ page }) => {
    await viewAsAdmin(page);
    const queries = await stubApi(page);
    await page.goto("/admin/client-errors", { timeout: 30_000 });

    // Every origin, unknown included, is shown until a filter is chosen.
    await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
    expect(queries[0].has("origin") || queries[0].has("impact") || queries[0].has("translated")).toBe(false);
    await expect(cards(page).filter({ hasText: "older client report" }).getByText("Unknown (1)")).toBeVisible();
    const crashed = cards(page).filter({ hasText: "app crashed" });
    await expect(crashed.getByText("Crash", { exact: true })).toBeVisible();
    await expect(crashed.getByText("App (1)")).toBeVisible();
    await expect(crashed.getByText("1 of 1 reports")).toBeVisible();

    await filter(page, "Origin").selectOption("third-party");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toContainText("ResourceLoadError");
    expect(queries.at(-1)!.get("origin")).toBe("third-party");

    await filter(page, "Origin").selectOption("");
    await filter(page, "Impact").selectOption("crash");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toContainText("app crashed");
    expect(queries.at(-1)!.get("impact")).toBe("crash");

    await filter(page, "Impact").selectOption("background");
    await expect(cards(page)).toHaveCount(2);

    await filter(page, "Translation").selectOption("not-translated");
    await expect(cards(page)).toHaveCount(1);
    expect(queries.at(-1)!.get("translated")).toBe("false");

    await filter(page, "Impact").selectOption("crash");
    await expect(page.getByText("No client errors match these filters.")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(cards(page)).toHaveCount(3);
  });

  test("AC 5.6.11 filters and cards fit a 390 px screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await viewAsAdmin(page);
    await stubApi(page);
    await page.goto("/admin/client-errors", { timeout: 30_000 });

    await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
    for (const name of ["Origin", "Impact", "Translation"] as const) await expect(filter(page, name)).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const shot = test.info().outputPath("client-errors-390.png");
    await page.screenshot({ path: shot, fullPage: true });
    await test.info().attach("client-errors-390", { path: shot, contentType: "image/png" });
  });
});
