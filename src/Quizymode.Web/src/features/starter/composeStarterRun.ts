import type { StarterPoolEntry } from "@/api/starter";
import { getStarterWorld } from "./starterWorlds";

export const STARTER_RUN_SIZE = 5;

/** mulberry32 seeded from a string, so one run seed always composes the same five questions. */
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Composes the fallback five-question run from the starter pool (#462, AC 3.0.2), used when the startup questions are
 * not available: exactly one flag with a picture when one exists, the rest text questions from other distinct worlds,
 * in random order. Gen AI is never included (#1033). Items never shown before come first, then the least recently
 * shown. Worlds the web app does not know are skipped, as is `genai`. Returns [] when five cannot be picked, so the
 * caller can fall back to the legacy quick quiz.
 */
export function composeStarterRun(pool: StarterPoolEntry[], seenIds: string[], seed: string): StarterPoolEntry[] {
  const random = seededRandom(seed);
  const seenRank = new Map(seenIds.map((id, index) => [id, index] as const));
  const rankOf = (entry: StarterPoolEntry): number => seenRank.get(entry.item.id) ?? -1;

  const usable: StarterPoolEntry[] = [];
  const knownIds = new Set<string>();
  for (const entry of pool) {
    if (entry.world === "genai" || !getStarterWorld(entry.world) || knownIds.has(entry.item.id)) continue;
    knownIds.add(entry.item.id);
    usable.push(entry);
  }
  if (usable.length < STARTER_RUN_SIZE) return [];

  const byWorld = new Map<string, StarterPoolEntry[]>();
  for (const entry of usable) {
    byWorld.set(entry.world, [...(byWorld.get(entry.world) ?? []), entry]);
  }

  const withJitter = <T,>(values: T[], key: (value: T) => number): T[] =>
    values
      .map((value) => ({ value, key: key(value), jitter: random() }))
      .sort((a, b) => a.key - b.key || a.jitter - b.jitter)
      .map((wrapped) => wrapped.value);

  const bestOf = (candidates: StarterPoolEntry[]): StarterPoolEntry | undefined => withJitter(candidates, rankOf)[0];
  const chosen: StarterPoolEntry[] = [];
  const take = (entry: StarterPoolEntry | undefined) => {
    if (entry && !chosen.includes(entry)) chosen.push(entry);
  };

  const flags = byWorld.get("flags") ?? [];
  const pictureFlags = flags.filter((entry) => Boolean(entry.item.questionImage));
  take(bestOf(pictureFlags.length > 0 ? pictureFlags : flags));

  // The other picks are text questions, so the flag is the run's only picture (#1044).
  const textOnly = (entries: StarterPoolEntry[]): StarterPoolEntry[] => entries.filter((entry) => !entry.item.questionImage);

  // Other distinct worlds: the ones holding the least recently shown item first.
  const otherWorlds = withJitter(
    [...byWorld.keys()].filter(
      (world) => !chosen.some((entry) => entry.world === world) && textOnly(byWorld.get(world) ?? []).length > 0,
    ),
    (world) => Math.min(...textOnly(byWorld.get(world) ?? []).map(rankOf)),
  );
  for (const world of otherWorlds) {
    if (chosen.length >= STARTER_RUN_SIZE) break;
    take(bestOf(textOnly(byWorld.get(world) ?? [])));
  }

  // Fewer than five worlds: top up with the best remaining text items.
  if (chosen.length < STARTER_RUN_SIZE) {
    for (const entry of withJitter(textOnly(usable).filter((candidate) => !chosen.includes(candidate)), rankOf)) {
      if (chosen.length >= STARTER_RUN_SIZE) break;
      take(entry);
    }
  }

  return chosen.length === STARTER_RUN_SIZE ? withJitter(chosen, () => 0) : [];
}

/** Cards shown when the run's own questions map to fewer than three worlds, in preference order. Never Gen AI. */
const DEFAULT_EXPLORE_WORLDS: readonly string[] = ["flags", "space", "animals", "food", "time", "body", "places"];

/** Three distinct world ids for the end cards: the run's worlds in run order, topped up with defaults. Never Gen AI. */
export function pickExploreWorlds(run: StarterPoolEntry[], count = 3): string[] {
  const worlds: string[] = [];
  for (const id of [...run.map((entry) => entry.world), ...DEFAULT_EXPLORE_WORLDS]) {
    if (worlds.length === count) break;
    if (id !== "genai" && getStarterWorld(id) && !worlds.includes(id)) worlds.push(id);
  }
  return worlds;
}
