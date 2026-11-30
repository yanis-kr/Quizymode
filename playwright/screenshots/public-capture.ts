import type { Page } from "@playwright/test";
import fs from "node:fs";
import { expect, test } from "../fixtures";
import type { GuideTheme } from "./theme-switch";

export const publicCaptureTest = test.extend({ storageState: { cookies: [], origins: [] } });
export const publicShotSlugs = new Set(["nav-geography-capitals-world", "keyword-filter"]);

/** Public shots keep the project context options and internal-browser fixture, with no saved account state. */
export async function preparePublicCapture(page: Page, slug: string, settle: () => Promise<void>) {
  await page.goto("/categories/geography/capitals/world?showAnswers=true", { waitUntil: "load", timeout: 20_000 });
  await settle();
  await page.getByRole("tab", { name: /^list$/i }).click();
  await settle();
  await expect(page.locator("h3.text-lg").first()).toBeVisible();

  if (slug === "keyword-filter") {
    const preferredKeywords = ["western-europe", "oceania", "belgium", "switzerland", "australia"];
    for (const keyword of preferredKeywords) {
      const chip = page.locator("button[title*='click to filter']").filter({ hasText: keyword }).first();
      if (!(await chip.isVisible())) continue;
      await chip.click();
      await settle();
      const selected = page.locator("button[title*='click to filter'][aria-pressed='true']").filter({ hasText: keyword });
      if (!(await selected.first().isVisible()) || !(await page.locator("h3.text-lg").first().isVisible())) continue;
      const matchingCard = page.locator("div.bg-surface.rounded-lg").filter({ has: selected.first() }).first();
      await expect(matchingCard.locator("h3.text-lg")).toBeVisible();
      await expect(matchingCard.getByText("Answer:", { exact: true })).toBeVisible();
      await expect(matchingCard.getByText("Explanation:", { exact: true })).toBeVisible();
      return;
    }
    throw new Error("keyword-filter: no active keyword with a visible question, answer and explanation");
  }
}

/** Remove a previous variant before checking so a rejected shot cannot publish an older PNG. */
export async function saveGuideVariant(page: Page, filename: string, slug: string, theme: GuideTheme) {
  if (publicShotSlugs.has(slug)) {
    fs.rmSync(filename, { force: true });
    const badges = page.locator("button[title^='Collection: '][title$=' (click to view)']");
    for (const badge of await badges.all()) {
      if (await badge.isVisible()) throw new Error(`${slug}/${theme}: question collection badge is visible`);
    }
  }
  await page.screenshot({ path: filename, fullPage: true, scale: "css" });
}
