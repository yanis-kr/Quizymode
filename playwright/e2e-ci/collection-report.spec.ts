/**
 * Report collection (#945), against the real API through the Development DevTest identity (CI job `e2e`). The web build
 * signs in as ci-user (the owner here); other viewers get a copy of the one DevTest identity module that reports
 * another user, an admin or nobody. Collections get random names and are removed afterwards. Every run uses its own
 * signed-in reporter, so the feedback rate limit of an earlier run does not apply.
 */
import { randomUUID } from "node:crypto";
import { test, expect } from "../fixtures";
import type { APIRequestContext, Page } from "@playwright/test";

const OWNER = { Authorization: "DevTest ci-user" };
const ADMIN = { Authorization: "DevTest ci-admin admin" };
const CONFIRMATION = "Thanks. Your report was sent for review.";

interface Viewer {
  userId: string;
  isAdmin: boolean;
}

const token = () => randomUUID().replace(/-/g, "").slice(0, 16);

/** A fixed module: the viewer reaches the page as data, never as generated code. */
const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

/** Serves the DevTest identity module as the given viewer; null is a signed-out visitor. */
async function viewAs(page: Page, viewer: Viewer | null): Promise<void> {
  const header = viewer ? `DevTest ${viewer.userId}${viewer.isAdmin ? " admin" : ""}` : null;
  await page.addInitScript(
    (stub) => {
      Object.assign(window, { __qmViewer: stub });
    },
    { identity: viewer, header },
  );
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

async function read<T>(request: APIRequestContext, path: string, headers = OWNER): Promise<T> {
  const response = await request.get(path, { headers, timeout: 30_000 });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

/** Runs a case with its own collections and removes them whatever the outcome. */
async function seeded(
  request: APIRequestContext,
  run: (create: (name: string, isPublic: boolean) => Promise<string>) => Promise<void>,
): Promise<void> {
  const ids: string[] = [];
  try {
    await run(async (name, isPublic) => {
      const response = await request.post("/api/collections", { headers: OWNER, data: { name, isPublic }, timeout: 30_000 });
      expect(response.status(), await response.text()).toBe(201);
      const { id } = (await response.json()) as { id: string };
      ids.push(id);
      return id;
    });
  } finally {
    for (const id of ids) await request.delete(`/api/collections/${id}`, { headers: OWNER, timeout: 30_000 });
  }
}

const reportButton = (page: Page) => page.getByRole("button", { name: "Report collection" });

async function openReport(page: Page) {
  await reportButton(page).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Report collection" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("Report collection", () => {
  test.describe.configure({ timeout: 90_000 });

  for (const { who, viewer } of [
    { who: "a signed-out visitor", viewer: null },
    { who: "a signed-in non-owner", viewer: { userId: `viewer-${token()}`, isAdmin: false } },
  ]) {
    test(`AC 4.8.11 @e2e ${who} can report a public collection and must give a reason`, async ({ page, request }) => {
      await seeded(request, async (create) => {
        const id = await create(`Public set ${token()}`, true);
        await viewAs(page, viewer);

        await page.goto(`/collections/${id}`, { timeout: 30_000 });
        const dialog = await openReport(page);
        const reason = dialog.getByLabel("Reason");
        const submit = dialog.getByRole("button", { name: "Submit report" });

        await expect(submit).toBeDisabled();
        await reason.fill("    ");
        await expect(submit).toBeDisabled();
        await expect(reason).toHaveAttribute("maxlength", "4000");
        await reason.fill("a".repeat(4000));
        await reason.press("End");
        await reason.pressSequentially("b");
        await expect(reason).toHaveValue("a".repeat(4000));
        await expect(submit).toBeEnabled();
        await reason.fill("x");
        await expect(submit).toBeEnabled();
      });
    });
  }

  test("AC 4.8.11 @e2e the owner and viewers of a private collection do not see the action", async ({ page, request }) => {
    await seeded(request, async (create) => {
      const publicId = await create(`Public set ${token()}`, true);
      const privateName = `Private set ${token()}`;
      const privateId = await create(privateName, false);

      for (const id of [publicId, privateId]) {
        await page.goto(`/collections/${id}`, { timeout: 30_000 });
        // The owner control appears only once ownership is known.
        await expect(page.getByRole("switch", { name: "Anyone with the link can view" })).toBeVisible({ timeout: 30_000 });
        await expect(reportButton(page)).toHaveCount(0);
      }

      for (const viewer of [null, { userId: `viewer-${token()}`, isAdmin: false }]) {
        const other = await page.context().newPage();
        await viewAs(other, viewer);
        const refused = other.waitForResponse(
          (response) => response.url().endsWith(`/api/collections/${privateId}`) && response.status() === 404,
          { timeout: 30_000 },
        );
        await other.goto(`/collections/${privateId}`, { timeout: 30_000 });
        await refused;
        await expect(other.getByRole("heading", { name: "Failed to load collection" })).toBeVisible({ timeout: 30_000 });
        await expect(reportButton(other)).toHaveCount(0);
        await expect(other.getByText(privateName)).toHaveCount(0);
        await other.close();
      }
    });
  });

  test("AC 4.8.14 @e2e a sent report is confirmed and changes nothing about the collection", async ({ page, request }) => {
    await seeded(request, async (create) => {
      const name = `Listed set ${token()}`;
      const id = await create(name, true);
      const listed = await request.put(`/api/collections/${id}`, {
        headers: OWNER,
        data: { name, isPublic: true, isDiscoverable: true },
        timeout: 30_000,
      });
      expect(listed.status(), await listed.text()).toBeLessThan(300);
      const collection = () => read<{ isPublic: boolean; isDiscoverable: boolean }>(request, `/api/collections/${id}`);
      const discover = () =>
        read<{ items: { id: string }[] }>(request, `/api/collections/discover?q=${encodeURIComponent(name)}`);
      const before = await collection();
      const listingBefore = await discover();
      expect(before).toMatchObject({ isPublic: true, isDiscoverable: true });
      expect(listingBefore.items.map((entry) => entry.id)).toEqual([id]);

      await viewAs(page, { userId: `reporter-${token()}`, isAdmin: false });
      await page.goto(`/collections/${id}`, { timeout: 30_000 });
      const dialog = await openReport(page);
      await dialog.getByLabel("Reason").fill(`Reason ${token()}`);
      const sent = page.waitForResponse((response) => response.url().endsWith("/api/feedback"), { timeout: 30_000 });
      await dialog.getByRole("button", { name: "Submit report" }).click();

      expect((await sent).status()).toBe(201);
      await expect(dialog.getByRole("status")).toHaveText(CONFIRMATION, { timeout: 15_000 });
      expect(await collection()).toEqual(before);
      expect(await discover()).toEqual(listingBefore);
    });
  });

  for (const { status, body, message } of [
    {
      status: 429,
      body: { detail: "Too many feedback submissions. Please wait a few minutes and try again." },
      message: "Too many feedback submissions",
    },
    { status: 500, body: {}, message: "We could not submit your feedback" },
  ]) {
    test(`AC 4.8.14 @e2e a report answered with ${status} keeps the reason and shows an error`, async ({ page, request }) => {
      await seeded(request, async (create) => {
        const id = await create(`Public set ${token()}`, true);
        await viewAs(page, null);
        await page.route("**/api/feedback", (route) =>
          route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }),
        );

        await page.goto(`/collections/${id}`, { timeout: 30_000 });
        const dialog = await openReport(page);
        const reason = `Reason ${token()}`;
        await dialog.getByLabel("Reason").fill(reason);
        await dialog.getByRole("button", { name: "Submit report" }).click();

        await expect(dialog.getByRole("alert")).toContainText(message, { timeout: 15_000 });
        await expect(dialog.getByLabel("Reason")).toHaveValue(reason);
        await expect(dialog.getByText(CONFIRMATION)).toHaveCount(0);
      });
    });
  }

  test("AC 5.11.6 @e2e the admin inbox shows collection reports with their collection and reporter", async ({
    page,
    request,
  }) => {
    await seeded(request, async (create) => {
      const name = `Reported set ${token()}`;
      const id = await create(name, true);
      const search = token();
      const reporter = { Authorization: `DevTest reporter-${token()}` };
      const report = async (reason: string, headers: Record<string, string>) => {
        const response = await request.post("/api/feedback", {
          headers,
          data: {
            type: "reportCollection",
            collectionId: id,
            currentUrl: `http://localhost:7000/collections/${id}`,
            details: reason,
          },
          timeout: 30_000,
        });
        expect(response.status(), await response.text()).toBe(201);
        return ((await response.json()) as { id: string }).id;
      };
      const reportIds: string[] = [];
      try {
        reportIds.push(await report(`Signed in ${search}`, reporter));
        reportIds.push(await report(`Anonymous ${search}`, {}));
        const { id: reporterId } = await read<{ id: string }>(request, "/api/users/me", reporter);

        await viewAs(page, { userId: "ci-admin", isAdmin: true });
        await page.goto("/admin/feedback", { timeout: 30_000 });
        await page.getByLabel("Type").selectOption({ label: "Collection report" }, { timeout: 30_000 });
        await page.getByRole("searchbox").fill(search);
        await page.getByRole("button", { name: "Search", exact: true }).click();

        const cards = page.getByTestId("feedback-item");
        await expect(cards).toHaveCount(2, { timeout: 15_000 });
        const signedIn = cards.filter({ hasText: `Signed in ${search}` });
        const anonymous = cards.filter({ hasText: `Anonymous ${search}` });
        for (const card of [signedIn, anonymous]) {
          await expect(card.getByText("Collection report", { exact: true })).toBeVisible();
          await expect(card.getByText("Reason", { exact: true })).toBeVisible();
          await expect(card).toContainText(`Collection id: ${id}`);
          await expect(card).toContainText(String(new Date().getFullYear()));
          await expect(card.getByRole("link", { name: "Open collection" })).toHaveAttribute("href", `/collections/${id}`);
        }
        await expect(signedIn).toContainText(`Reporter: ${reporterId}`);
        await expect(anonymous).toContainText("Reporter: anonymous");

        // The other types do not list these reports.
        await page.getByLabel("Type").selectOption({ label: "Report an issue" });
        await expect(cards).toHaveCount(0, { timeout: 15_000 });
        await page.getByLabel("Type").selectOption({ label: "Collection report" });

        await signedIn.getByRole("link", { name: "Open collection" }).click({ timeout: 15_000 });
        await expect(page).toHaveURL(new RegExp(`/collections/${id}`));
        await expect(page.getByRole("heading", { name })).toBeVisible({ timeout: 30_000 });
      } finally {
        for (const reportId of reportIds) {
          await request.put(`/api/admin/feedback/${reportId}/status`, { headers: ADMIN, data: { status: "Archived" } });
        }
      }
    });
  });
});
