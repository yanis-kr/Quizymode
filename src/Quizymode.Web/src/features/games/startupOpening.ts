import { seededShuffle } from "@/features/items/learn/learnRun";
import type { ItemResponse } from "@/types/api";

/** Questions in the opening mix of a Games startup visit. */
export const STARTUP_OPENING_SIZE = 5;

export type OpeningType = "geography" | "funny" | "aha";

/** Classifies by existing metadata, case-insensitively: category `geography`, keyword `funny`, keyword `aha-moments`. */
export function isOfType(item: ItemResponse, type: OpeningType): boolean {
  if (type === "geography") return (item.category ?? "").trim().toLowerCase() === "geography";
  const keyword: string = type === "funny" ? "funny" : "aha-moments";
  return (item.keywords ?? []).some((entry) => (entry.name ?? "").trim().toLowerCase() === keyword);
}

export const OPENING_TYPES: readonly OpeningType[] = ["geography", "funny", "aha"];

/**
 * Item ids for the opening of a startup run (AC 3.20.47-3.20.49): one random geography/flag, one funny and one aha item
 * (each only when the pool has one), filled up to `count` with random other items, then put in a random order. Seeded
 * by `runId` and independent of pool order, so a run is reproducible and different runs differ. No id repeats; a pool
 * smaller than `count` yields what exists. Match Race passes its pair count: 3 gives the three types first, 6 the
 * five plus one more random item.
 */
export function buildStartupOpening(
  pool: readonly ItemResponse[],
  runId: string,
  count: number = STARTUP_OPENING_SIZE,
): string[] {
  const sorted: ItemResponse[] = [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const picked: string[] = [];
  for (const type of OPENING_TYPES) {
    const candidates: string[] = sorted
      .filter((item) => !picked.includes(item.id) && isOfType(item, type))
      .map((item) => item.id);
    if (candidates.length > 0) picked.push(seededShuffle(candidates, `${runId}:opening:${type}`)[0]);
  }
  const typed: string[] = picked.slice(0, count);
  const rest: string[] = sorted.map((item) => item.id).filter((id) => !typed.includes(id));
  const fill: string[] = seededShuffle(rest, `${runId}:opening:fill`).slice(0, Math.max(0, count - typed.length));
  return seededShuffle([...typed, ...fill], `${runId}:opening:order`);
}
