import type { StarterPool, StarterPoolEntry } from "@/api/starter";
import { buildGamePool } from "@/features/games/gameRoster";
import { OPENING_TYPES, buildStartupOpening, isOfType } from "@/features/games/startupOpening";
import type { ItemResponse } from "@/types/api";
import { STARTER_RUN_SIZE } from "./composeStarterRun";

/** The explore-next world a collection question belongs to, from its taxonomy; "" when no card matches. */
function worldOf(item: ItemResponse): string {
  const category = (item.category ?? "").trim().toLowerCase();
  const keywords = new Set((item.keywords ?? []).map((entry) => (entry.name ?? "").trim().toLowerCase()));
  if (category === "geography") return keywords.has("flags") ? "flags" : "places";
  if (category === "history") return "time";
  if (keywords.has("astronomy")) return "space";
  if (keywords.has("anatomy")) return "body";
  if (keywords.has("animals")) return "animals";
  if (keywords.has("food-drink")) return "food";
  return "";
}

/**
 * Composes a `/start` run from the startup collection (#1033, AC 3.0.2): five short text questions with at least one
 * geography or flag, one funny and one aha item (each only when the collection has one), in random order. Questions not
 * seen before come first, then the least recently shown. The "did you know" line comes from the starter pool when the
 * question is in it, otherwise from the question's explanation. Returns [] when fewer than five questions are usable.
 */
export function composeCollectionRun(
  items: readonly ItemResponse[],
  seenIds: readonly string[],
  seed: string,
  starterPool: StarterPool | null,
): StarterPoolEntry[] {
  const usable = buildGamePool(items);
  if (usable.length < STARTER_RUN_SIZE) return [];

  const seenRank = new Map(seenIds.map((id, index) => [id, index] as const));
  const byAge = [...usable].sort((a, b) => (seenRank.get(a.id) ?? -1) - (seenRank.get(b.id) ?? -1));

  // Candidates are the unseen questions, plus the oldest seen ones needed to cover a type or to reach five.
  const candidates = byAge.filter((item) => !seenRank.has(item.id));
  for (const type of OPENING_TYPES) {
    if (candidates.some((item) => isOfType(item, type))) continue;
    const oldest = byAge.find((item) => isOfType(item, type));
    if (oldest) candidates.push(oldest);
  }
  for (const item of byAge) {
    if (candidates.length >= STARTER_RUN_SIZE) break;
    if (!candidates.includes(item)) candidates.push(item);
  }

  const byId = new Map(candidates.map((item) => [item.id, item] as const));
  return buildStartupOpening(candidates, seed, STARTER_RUN_SIZE).map((id) => toStarterEntry(byId.get(id)!, starterPool));
}

export function toStarterEntry(item: ItemResponse, starterPool: StarterPool | null): StarterPoolEntry {
  const known = starterPool?.items.find((entry) => entry.item.id === item.id);
  return { item, world: worldOf(item), wowLine: known?.wowLine || item.explanation || "" };
}
