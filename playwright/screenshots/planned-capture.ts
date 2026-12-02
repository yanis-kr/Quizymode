import type { Page } from "@playwright/test";
import { expect } from "../fixtures";
import { questionStem } from "../../scripts/user-guide-plan.js";
import type { GuidePlan, PlannedStep } from "./guide-plan";

export async function verifyPlannedCapture(
  page: Page,
  slug: string,
  step: Extract<PlannedStep, { status: "planned" }>,
) {
  const expectedPath = new URL(step.route, page.url()).pathname;
  await expect(page).toHaveURL((url) => url.pathname === expectedPath);
  if (step.expectedChild) {
    const label = step.expectedChild === "other" ? "Others" : step.expectedChild;
    const card = page.getByRole("button").filter({
      has: page.getByRole("heading", { name: label, exact: true }),
    });
    await expect(card).toBeVisible();
    return;
  }

  const detail = page.getByTitle("View question details", { exact: true });
  const [itemId] = step.questionIds;
  const itemPath = `/items/${itemId}`;
  await expect(detail).toBeVisible();
  expect(new URL((await detail.getAttribute("href"))!, page.url()).pathname).toBe(itemPath);
  if (slug === "mode-flashcards") {
    await expect(page.getByTestId("flashcard-front")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show answer and explanation" })).toBeVisible();
  } else if (slug === "mode-quiz") {
    await expect(page.getByRole("heading", { name: "Question", exact: true })).toBeVisible();
    const options = page.getByRole("group", { name: "Answer options" }).locator("button[aria-keyshortcuts]");
    await expect(options.nth(0)).toBeEnabled();
    await expect(options.nth(1)).toBeEnabled();
  } else {
    await expect(page.locator(`[id="q-${itemId}"]`)).toBeVisible();
    await expect(page.getByRole("tab", { name: "List", exact: true, selected: true })).toBeVisible();
    await expect(page.getByText("Answer:", { exact: true }).first()).toBeVisible();
    if (slug === "items-add-to-collection") {
      await expect(page.locator("button[title^='Add to ']")).toBeVisible();
    }
  }
}

export async function verifyFixedKeywordFilter(page: Page, plan: GuidePlan) {
  const dynamicStems = new Set(Object.values(plan.steps)
    .flatMap((step) => step.status === "planned" && step.question ? [questionStem(step.question)] : []));
  const shown = await page.locator("h3.text-lg").allTextContents();
  if (shown.some((question) => dynamicStems.has(questionStem(question)))) {
    throw new Error("keyword-filter: a displayed question repeats a planned question");
  }
}
