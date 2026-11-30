/**
 * A change refused for blocked language shows what needs attention, keeps what was typed and is not shown as saved
 * (#944), against the real API through the Development DevTest identity (CI job `e2e`). Data is seeded through the API
 * with unique names and removed afterwards.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect } from "../fixtures";
import type { APIRequestContext, Page } from "@playwright/test";

const HEADERS = { Authorization: "DevTest ci-user" };
const REFUSAL = /Blocked language found\./;

// Read from the API's own list, so no blocked word is written into this file.
const BLOCKED_TERM = (
  JSON.parse(
    readFileSync(resolve("src/Quizymode.Api/Data/moderation/text-moderation-terms.json"), "utf8"),
  ) as { blockedTerms: string[] }
).blockedTerms[0];

interface Scope {
  category: string;
  navigationKeyword1: string;
  navigationKeyword2: string;
}

interface Seed {
  items: string[];
  collections: string[];
}

const token = () => randomUUID().replace(/-/g, "").slice(0, 16);

async function pickScope(request: APIRequestContext): Promise<Scope> {
  const response = await request.get("/api/taxonomy", { headers: HEADERS, timeout: 30_000 });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as {
    categories: { slug: string; groups: { slug: string; keywords: { slug: string }[] }[] }[];
  };
  for (const category of body.categories) {
    for (const group of category.groups) {
      const keyword = group.keywords[0];
      if (keyword) return { category: category.slug, navigationKeyword1: group.slug, navigationKeyword2: keyword.slug };
    }
  }
  throw new Error("The seeded taxonomy has no category with a topic and a subtopic.");
}

async function createItem(request: APIRequestContext, seed: Seed, question: string, groupLabel?: string): Promise<string> {
  const response = await request.post("/api/items", {
    headers: HEADERS,
    timeout: 30_000,
    data: {
      ...(await pickScope(request)),
      question,
      groupLabel,
      correctAnswer: `Right ${token()}`,
      incorrectAnswers: ["Wrong one", "Wrong two"],
      explanation: "Because it is.",
      isPrivate: true,
    },
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
  const { id } = (await response.json()) as { id: string };
  seed.items.push(id);
  return id;
}

async function createCollection(request: APIRequestContext, seed: Seed, name: string, isPublic: boolean): Promise<string> {
  const response = await request.post("/api/collections", { headers: HEADERS, data: { name, isPublic } });
  expect(response.status(), await response.text()).toBe(201);
  const { id } = (await response.json()) as { id: string };
  seed.collections.push(id);
  return id;
}

async function addItem(request: APIRequestContext, collectionId: string, itemId: string): Promise<void> {
  const response = await request.post(`/api/collections/${collectionId}/items`, { headers: HEADERS, data: { itemId } });
  expect(response.status(), await response.text()).toBe(201);
}

async function read<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path, { headers: HEADERS, timeout: 30_000 });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

const itemIdsOf = async (request: APIRequestContext, collectionId: string) =>
  (await read<{ items: { id: string }[] }>(request, `/api/items?collectionId=${collectionId}&page=1&pageSize=20`)).items.map(
    (item) => item.id,
  );

const refusal = (page: Page) => page.getByRole("alert").filter({ hasText: REFUSAL });

/** Runs a case with its own seeded data and removes that data whatever the outcome. */
async function seeded(request: APIRequestContext, run: (seed: Seed) => Promise<void>): Promise<void> {
  const seed: Seed = { items: [], collections: [] };
  try {
    await run(seed);
  } finally {
    for (const id of seed.items) await request.delete(`/api/items/${id}`, { headers: HEADERS, timeout: 30_000 });
    for (const id of seed.collections) await request.delete(`/api/collections/${id}`, { headers: HEADERS, timeout: 30_000 });
  }
}

test.describe("AC 1.7.7 @e2e blocked language in content others can see", () => {
  test.describe.configure({ timeout: 90_000 });

  test("AC 1.7.7 @e2e creating a public collection with a blocked name", async ({ page, request }) => {
    const name = `${BLOCKED_TERM} ${token()}`;

    await page.goto("/collections?tab=mine", { timeout: 30_000 });
    await page.getByRole("button", { name: "Create Collection" }).first().click({ timeout: 30_000 });
    await page.getByLabel("Collection Name").fill(name);
    await page.getByLabel(/Anyone with the link can view/).check();
    await page.getByRole("button", { name: "Create", exact: true }).click();

    await expect(refusal(page)).toContainText("Collection name", { timeout: 15_000 });
    await expect(page.getByLabel("Collection Name")).toHaveValue(name);
    const { collections } = await read<{ collections: { name: string }[] }>(request, "/api/collections");
    expect(collections.map((collection) => collection.name)).not.toContain(name);
  });

  test("AC 1.7.7 @e2e editing a public collection to a blocked name", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const name = `Clean set ${token()}`;
      const blockedName = `${BLOCKED_TERM} ${token()}`;
      const id = await createCollection(request, seed, name, true);

      await page.goto("/collections?tab=mine", { timeout: 30_000 });
      const card = page
        .locator("div")
        .filter({ has: page.getByRole("heading", { name }) })
        .filter({ has: page.getByTitle("Edit collection") })
        .last();
      await card.getByTitle("Edit collection").click({ timeout: 30_000 });
      await page.locator("#edit-collection-name").fill(blockedName);
      await page.getByRole("button", { name: "Save", exact: true }).click();

      await expect(refusal(page)).toContainText("Collection name", { timeout: 15_000 });
      await expect(page.locator("#edit-collection-name")).toHaveValue(blockedName);
      expect((await read<{ name: string }>(request, `/api/collections/${id}`)).name).toBe(name);
    });
  });

  test("AC 1.7.7 @e2e turning link access on while a question is blocked", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const question = `${BLOCKED_TERM} ${token()}?`;
      const itemId = await createItem(request, seed, question);
      const id = await createCollection(request, seed, `Private set ${token()}`, false);
      await addItem(request, id, itemId);

      await page.goto(`/collections/${id}`, { timeout: 30_000 });
      const access = page.getByRole("switch", { name: "Anyone with the link can view" });
      await access.click({ timeout: 30_000 });

      await expect(refusal(page)).toBeVisible({ timeout: 15_000 });
      await expect(refusal(page).getByRole("link", { name: question })).toHaveAttribute("href", `/items/${itemId}/edit`);
      await expect(access).toHaveAttribute("aria-checked", "false");
      expect((await read<{ isPublic: boolean }>(request, `/api/collections/${id}`)).isPublic).toBe(false);
    });
  });

  test("AC 1.7.7 @e2e turning link access on while a question is blocked in its group label", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const question = `Clean question ${token()}?`;
      const itemId = await createItem(request, seed, question, BLOCKED_TERM);
      const id = await createCollection(request, seed, `Private set ${token()}`, false);
      await addItem(request, id, itemId);

      await page.goto(`/collections/${id}`, { timeout: 30_000 });
      const access = page.getByRole("switch", { name: "Anyone with the link can view" });
      await access.click({ timeout: 30_000 });

      await expect(refusal(page)).toContainText("Group label", { timeout: 15_000 });
      await expect(refusal(page).getByRole("link", { name: question })).toHaveAttribute("href", `/items/${itemId}/edit`);
      await expect(access).toHaveAttribute("aria-checked", "false");
      expect((await read<{ isPublic: boolean }>(request, `/api/collections/${id}`)).isPublic).toBe(false);
    });
  });

  test("AC 1.7.7 @e2e adding a blocked question to a public collection from both dialogs", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const search = token();
      const question = `${BLOCKED_TERM} ${search}?`;
      const itemId = await createItem(request, seed, question);
      const name = `Public set ${token()}`;
      const id = await createCollection(request, seed, name, true);

      await page.goto(`/collections/${id}`, { timeout: 30_000 });
      await page.getByRole("button", { name: "Add to collection" }).click({ timeout: 30_000 });
      const picker = page.getByRole("dialog", { name: "Add to collection" });
      await picker.getByLabel("Find your question").fill(search);
      await picker.getByRole("button", { name: "Add", exact: true }).click({ timeout: 15_000 });

      await expect(refusal(page)).toBeVisible({ timeout: 15_000 });
      await expect(picker.getByLabel("Find your question")).toHaveValue(search);
      expect(await itemIdsOf(request, id)).toEqual([]);

      await page.goto(`/explore/item/${itemId}`, { timeout: 30_000 });
      await page.getByTitle("Manage collections").filter({ visible: true }).first().click({ timeout: 30_000 });
      const manage = page.getByRole("dialog", { name: "Manage Collections" });
      const box = manage.getByRole("checkbox", { name, exact: true });
      await box.click({ timeout: 15_000 });

      await expect(refusal(page)).toBeVisible({ timeout: 15_000 });
      await expect(box).not.toBeChecked();
      expect(await itemIdsOf(request, id)).toEqual([]);
    });
  });

  test("AC 1.7.7 @e2e adding a blocked question to a public collection from both dialogs in its group label", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const search = token();
      const question = `Clean question ${search}?`;
      const itemId = await createItem(request, seed, question, BLOCKED_TERM);
      const name = `Public set ${token()}`;
      const id = await createCollection(request, seed, name, true);

      await page.goto(`/collections/${id}`, { timeout: 30_000 });
      await page.getByRole("button", { name: "Add to collection" }).click({ timeout: 30_000 });
      const picker = page.getByRole("dialog", { name: "Add to collection" });
      await picker.getByLabel("Find your question").fill(search);
      await picker.getByRole("button", { name: "Add", exact: true }).click({ timeout: 15_000 });

      await expect(refusal(page)).toContainText("Group label", { timeout: 15_000 });
      await expect(picker.getByLabel("Find your question")).toHaveValue(search);
      expect(await itemIdsOf(request, id)).toEqual([]);

      await page.goto(`/explore/item/${itemId}`, { timeout: 30_000 });
      await page.getByTitle("Manage collections").filter({ visible: true }).first().click({ timeout: 30_000 });
      const manage = page.getByRole("dialog", { name: "Manage Collections" });
      const box = manage.getByRole("checkbox", { name, exact: true });
      await box.click({ timeout: 15_000 });

      await expect(refusal(page)).toContainText("Group label", { timeout: 15_000 });
      await expect(box).not.toBeChecked();
      expect(await itemIdsOf(request, id)).toEqual([]);
    });
  });

  test("AC 1.7.7 @e2e editing a question in a public collection", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const question = `Clean question ${token()}?`;
      const blockedQuestion = `${BLOCKED_TERM} ${token()}?`;
      const itemId = await createItem(request, seed, question);
      const id = await createCollection(request, seed, `Public set ${token()}`, true);
      await addItem(request, id, itemId);

      await page.goto(`/items/${itemId}/edit`, { timeout: 30_000 });
      const field = page.locator("textarea").first();
      await expect(field).toHaveValue(question, { timeout: 30_000 });
      await field.fill(blockedQuestion);
      await page.getByRole("button", { name: "Save", exact: true }).click();

      await expect(page.getByText(REFUSAL)).toContainText("Question", { timeout: 15_000 });
      await expect(field).toHaveValue(blockedQuestion);
      expect(page.url()).toContain(`/items/${itemId}/edit`);
      expect((await read<{ question: string }>(request, `/api/items/${itemId}`)).question).toBe(question);
    });
  });

  test("AC 1.7.7 @e2e editing a group label in a public collection", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const question = `Clean question ${token()}?`;
      const blockedQuestion = BLOCKED_TERM;
      const itemId = await createItem(request, seed, question);
      const id = await createCollection(request, seed, `Public set ${token()}`, true);
      await addItem(request, id, itemId);

      await page.goto(`/items/${itemId}/edit`, { timeout: 30_000 });
      const options = page.getByRole("button", { name: "More options", exact: true });
      await expect(options).toHaveAttribute("aria-expanded", "true");
      const field = page.getByLabel("Group label");
      await expect(field).toHaveValue("", { timeout: 30_000 });
      await field.fill(blockedQuestion);
      await options.click();
      await page.getByRole("button", { name: "Save", exact: true }).click();

      await expect(page.getByText(REFUSAL)).toContainText("Group label", { timeout: 15_000 });
      await expect(field).toHaveValue(blockedQuestion);
      await expect(page.getByRole("button", { name: "More options", exact: true })).toHaveAttribute("aria-expanded", "true");
      expect(page.url()).toContain(`/items/${itemId}/edit`);
      expect((await read<{ question: string }>(request, `/api/items/${itemId}`)).question).toBe(question);
    });
  });

  for (const action of ["Save and study", "Save and add another"]) {
    test(`AC 1.7.7 @e2e ${action} reports the saved question whose group label blocks collection sharing`, async ({ page, request }) => {
      await seeded(request, async (seed) => {
        const id = await createCollection(request, seed, `Active ${token()}`, true);
        await page.route("**/api/users/settings", async (route) => {
          if (route.request().method() !== "GET") return route.fallback();
          const response = await route.fetch();
          const body = await response.json();
          await route.fulfill({ response, json: { ...body, settings: { ...body.settings, ActiveCollectionId: id } } });
        });
        const scope = await pickScope(request);
        await page.goto(`/create/question?category=${scope.category}&keywords=${scope.navigationKeyword1},${scope.navigationKeyword2}`, { timeout: 30_000 });
        const question = `Saved privately ${token()}?`;
        await page.getByLabel("Question *", { exact: true }).fill(question, { timeout: 30_000 });
        await page.getByLabel("Correct Answer *", { exact: true }).fill("Paris");
        await page.getByLabel("Incorrect answer 1", { exact: true }).fill("London");
        await page.getByRole("button", { name: "More options", exact: true }).click();
        await page.getByLabel("Group label").fill(BLOCKED_TERM);
        const created = page.waitForResponse((response) => response.url().endsWith("/api/items") && response.request().method() === "POST");
        await page.getByRole("button", { name: action, exact: true }).click();
        const response = await created;
        expect(response.status()).toBe(201);
        const { id: itemId } = await response.json();
        seed.items.push(itemId);
        const alert = page.getByRole("alert").filter({ hasText: "Question saved, but not added to the collection" });
        await expect(alert).toContainText("Group label", { timeout: 15_000 });
        expect(await itemIdsOf(request, id)).toEqual([]);
        expect((await read<{ groupLabel: string }>(request, `/api/items/${itemId}`)).groupLabel).toBe(BLOCKED_TERM);
        if (action === "Save and add another") {
          await expect(alert.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute("href", `/items/${itemId}/edit`);
          await expect(page.getByRole("status").filter({ hasText: "Saved. Add the next question." })).toHaveCount(0);
        } else {
          await expect(page).toHaveURL(new RegExp(`/items/${itemId}/edit`));
        }
      });
    });
  }

  test("AC 1.7.7 @e2e a blocked public group label opens More options and preserves the create form", async ({ page, request }) => {
    const module = [
      "export const parseDevTestUser = () => ({ userId: 'ci-admin', isAdmin: true });",
      "export const devTestIdentity = parseDevTestUser;",
      "export const devTestAuthorization = () => 'DevTest ci-admin admin';",
    ].join("\n");
    await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: module }));
    const scope = await pickScope(request);
    await page.goto(`/create/question?category=${scope.category}&keywords=${scope.navigationKeyword1},${scope.navigationKeyword2}`, { timeout: 30_000 });
    const question = `Refused public ${token()}?`;
    await page.getByLabel("Question *", { exact: true }).fill(question, { timeout: 30_000 });
    await page.getByLabel("Correct Answer *", { exact: true }).fill("Paris");
    await page.getByLabel("Incorrect answer 1", { exact: true }).fill("London");
    await page.getByLabel("Private question").uncheck();
    const options = page.getByRole("button", { name: "More options", exact: true });
    await options.click();
    await page.getByLabel("Group label").fill(BLOCKED_TERM);
    await options.click();
    await page.getByRole("button", { name: "Save and study", exact: true }).click();
    await expect(page.getByText(REFUSAL)).toContainText("Group label", { timeout: 15_000 });
    await expect(options).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByLabel("Group label")).toHaveValue(BLOCKED_TERM);
    await expect(page.getByLabel("Question *", { exact: true })).toHaveValue(question);
    await expect(page).toHaveURL(/\/create\/question/);
  });

  test("AC 1.7.7 @e2e adding and editing a blocked comment", async ({ page, request }) => {
    await seeded(request, async (seed) => {
      const itemId = await createItem(request, seed, `Commented question ${token()}?`);
      const blockedComment = `${BLOCKED_TERM} ${token()}`;
      const comments = async () =>
        (await read<{ comments: { text: string }[] }>(request, `/api/comments?itemId=${itemId}`)).comments.map(
          (comment) => comment.text,
        );

      await page.goto(`/items/${itemId}/comments`, { timeout: 30_000 });
      const draft = page.getByPlaceholder("Write your comment...");
      await draft.fill(blockedComment, { timeout: 30_000 });
      await page.getByRole("button", { name: "Post Comment" }).click();

      await expect(refusal(page)).toContainText("Comment", { timeout: 15_000 });
      await expect(draft).toHaveValue(blockedComment);
      expect(await comments()).toEqual([]);

      const earlier = `Earlier comment ${token()}`;
      await draft.fill(earlier);
      await page.getByRole("button", { name: "Post Comment" }).click();
      await page.getByTitle("Edit comment").click({ timeout: 15_000 });
      const edit = page.locator("textarea").nth(1);
      await expect(edit).toHaveValue(earlier);
      await edit.fill(blockedComment);
      await page.getByRole("button", { name: "Save", exact: true }).click();

      await expect(refusal(page)).toContainText("Comment", { timeout: 15_000 });
      await expect(edit).toHaveValue(blockedComment);
      expect(await comments()).toEqual([earlier]);
    });
  });
});
