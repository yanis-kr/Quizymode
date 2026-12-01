import type { ItemResponse } from "@/types/api";

export interface CollectionSearchState {
  collectionSearch: { collectionId: string; term: string };
}

/** History state keeps collection search out of URLs and page-view telemetry. */
export function collectionSearchTerm(state: unknown, collectionId: string | undefined): string {
  if (!collectionId || !state || typeof state !== "object" || !("collectionSearch" in state)) return "";
  const search = state.collectionSearch;
  if (!search || typeof search !== "object" || !("collectionId" in search) || !("term" in search)) return "";
  return search.collectionId === collectionId && typeof search.term === "string" ? search.term : "";
}

export function withCollectionSearch(state: unknown, collectionId: string, term: string): CollectionSearchState {
  return {
    ...(state && typeof state === "object" ? state : {}),
    collectionSearch: { collectionId, term },
  };
}

/**
 * Case-insensitive substring match over the visible text of a collection item:
 * question, correct answer, incorrect answers and explanation (#555, AC 1.5.12).
 * A blank or whitespace-only term matches every item.
 */
export function filterCollectionItems(items: ItemResponse[], term: string): ItemResponse[] {
  const needle = term.trim().toLowerCase();
  if (needle === "") return items;
  return items.filter((item) => {
    const haystacks = [
      item.question,
      item.correctAnswer,
      ...(item.incorrectAnswers ?? []),
      item.explanation,
    ];
    return haystacks.some((text) => (text ?? "").toLowerCase().includes(needle));
  });
}
