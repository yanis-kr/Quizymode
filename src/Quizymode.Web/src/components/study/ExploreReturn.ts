import { matchPath } from "react-router-dom";
import { sanitizeInAppPath } from "@/utils/safeInAppPath";
import type { ItemResponse } from "@/types/api";
import type { FlashcardGrades } from "@/features/items/flashcards/flashcardDeck";

export interface FlashcardRun {
  scopeKey: string;
  nonce: number;
  roundKey: number;
  order: string[] | null;
  grades: FlashcardGrades;
  loopIds: string[] | null;
  isFinished: boolean;
}

interface ExploreVisit {
  key: string;
  url: string;
  detailItemId: string;
  historyIndex: number | undefined;
  scrollY: number;
  items: ItemResponse[];
  currentIndex: number;
  category: string | undefined;
  run: FlashcardRun;
  telemetry: { scopeKey: string; runId: string } | null;
  enqueuedIds: string[];
}

// Only the latest details excursion can restore its originating browser history entry.
let visit: ExploreVisit | undefined;

export function validExploreReturn(value: string | null): string | null {
  const safe = sanitizeInAppPath(value);
  if (!safe) return null;
  const pathname = safe.split(/[?#]/)[0];
  const routes = [
    "/explore", "/explore/:category", "/explore/item/:itemId",
    "/explore/:category/item/:itemId", "/explore/collections/:collectionId",
    "/explore/collections/:collectionId/:slug", "/explore/collections/:collectionId/item/:itemId",
    "/explore/collections/:collectionId/:slug/item/:itemId",
  ];
  return routes.some((path) => matchPath({ path, end: true }, pathname)) ? safe : null;
}

export function rememberExploreVisit(snapshot: Omit<ExploreVisit, "historyIndex" | "scrollY">): void {
  visit = { ...snapshot, historyIndex: window.history.state?.idx, scrollY: window.scrollY };
}

export function restoredExploreVisit(key: string, url: string): ExploreVisit | undefined {
  return visit?.key === key && visit.url === url ? visit : undefined;
}

export function canReturnToExploreVisit(state: unknown, url: string, itemId: string): boolean {
  const key = (state as { exploreReturnKey?: string } | null)?.exploreReturnKey;
  return !!visit && visit.key === key && visit.url === url && visit.detailItemId === itemId &&
    typeof visit.historyIndex === "number" && window.history.state?.idx === visit.historyIndex + 1;
}

export function forgetExploreVisit(key: string): void {
  if (visit?.key === key) visit = undefined;
}
