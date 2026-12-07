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
 * Composes the fallback five-question run from the starter pool (#462, AC 3.0.2), used when the startup collection is
 * not usable: question 1 is a flag with a picture when one exists, Gen AI is never included (#1033), and the rest come
 * from other distinct worlds; when the pool allows, a second picture question replaces the last other-world pick. Items never shown before come first,
 * then the least recently shown. Worlds the web app does not know are skipped, as is `genai`. Returns [] when fewer than five usable
 * items exist, so the caller can fall back to the legacy quick quiz.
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

  // Other distinct worlds: the ones holding the least recently shown item first.
  const otherWorlds = withJitter(
    [...byWorld.keys()].filter((world) => !chosen.some((entry) => entry.world === world)),
    (world) => Math.min(...(byWorld.get(world) ?? []).map(rankOf)),
  );
  for (const world of otherWorlds) {
    if (chosen.length >= STARTER_RUN_SIZE) break;
    take(bestOf(byWorld.get(world) ?? []));
  }

  // Fewer than five worlds: top up with the best remaining items.
  if (chosen.length < STARTER_RUN_SIZE) {
    for (const entry of withJitter(usable.filter((candidate) => !chosen.includes(candidate)), rankOf)) {
      if (chosen.length >= STARTER_RUN_SIZE) break;
      take(entry);
    }
  }

  // Pictures (#650): when fewer than two picked items have one, the last other-world pick (never the
  // opening flag) is swapped for the best remaining picture item, so a run can show two picture questions.
  const hasPicture = (entry: StarterPoolEntry): boolean => Boolean(entry.item.questionImage);
  if (chosen.length === STARTER_RUN_SIZE && chosen.filter(hasPicture).length < 2) {
    const extraPicture = bestOf(usable.filter((entry) => hasPicture(entry) && !chosen.includes(entry)));
    let replaceAt = -1;
    for (let i = chosen.length - 1; i > 0; i -= 1) {
      if (!hasPicture(chosen[i]!)) {
        replaceAt = i;
        break;
      }
    }
    // Never swap in an item shown more recently than the one it replaces, so unseen items keep priority.
    if (extraPicture && replaceAt > 0 && rankOf(extraPicture) <= rankOf(chosen[replaceAt]!)) chosen[replaceAt] = extraPicture;
  }

  // The first pick stays first (the flag hook); the rest are shuffled.
  const [first, ...rest] = chosen;
  const shuffled = withJitter(rest, () => 0);
  return first ? [first, ...shuffled] : [];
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
