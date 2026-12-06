import { seededShuffle } from "@/features/items/learn/learnRun";

/**
 * Order of one pass over the deck. Every id appears once per cycle, the same run id and cycle always give the same
 * order, and the first card of a new cycle is never the last card of the previous one.
 */
export function cycleOrder(
  ids: readonly string[],
  runId: string,
  cycle: number,
  previousLastId: string | null,
): string[] {
  const order: string[] = seededShuffle(ids, `${runId}:cycle:${cycle}`);
  if (order.length > 1 && previousLastId !== null && order[0] === previousLastId) {
    [order[0], order[1]] = [order[1], order[0]];
  }
  return order;
}

/**
 * Order of the first pass: the opening picks that are in the deck come first, in the given order (AC 3.20.47), then
 * the rest in its cycle-0 order. Without picks this is exactly `cycleOrder(ids, runId, 0, null)` (AC 3.20.52).
 */
export function openingOrder(ids: readonly string[], runId: string, openingIds: readonly string[]): string[] {
  const deck = new Set<string>(ids);
  const picks: string[] = [...new Set(openingIds)].filter((id) => deck.has(id));
  if (picks.length === 0) return cycleOrder(ids, runId, 0, null);
  const pickSet = new Set<string>(picks);
  return [
    ...picks,
    ...cycleOrder(
      ids.filter((id) => !pickSet.has(id)),
      runId,
      0,
      null,
    ),
  ];
}
