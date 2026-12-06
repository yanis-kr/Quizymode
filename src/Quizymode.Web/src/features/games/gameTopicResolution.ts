import { isTopicPath, mergeTopics } from "@/features/interests/topicPaths";
import type { InterestsStatus } from "@/features/interests/useInterests";

export type GameTopicResolution =
  | { mode: "explicit" }
  /** `byDefault`: no topics are chosen, the URL names no scope and no usable startup collection is set (AC 3.20.29). */
  | { mode: "all"; byDefault?: boolean }
  | { mode: "topics"; topics: string[] }
  /** Saved topics plus at least one favorite collection, played as one roster (#1018). `topics` may be empty. */
  | { mode: "favorites"; topics: string[]; collectionIds: string[] }
  /** The admin-chosen startup collection for a visitor with no topics, no scope and no `?all=1` (#1013). */
  | { mode: "startup"; collectionId: string; name: string | null }
  /** `startupLoading`: the default visit is waiting for GET /games/startup or its collection items (#1013). */
  | { mode: "loading" | "error" | "startupLoading" };

/** The visitor's favorite collections (#1017) as the resolution needs them; absent means none are considered. */
export interface FavoriteCollectionsInput {
  status: InterestsStatus;
  collectionIds: readonly string[];
}

/**
 * Inference must never broaden an explicit preference. An explicit scope or `?all=1` ignores saved topics and favorite
 * collections; otherwise both must be known before anything is chosen, and any favorite collection makes the visit a
 * favorites union (#1018).
 */
export function resolveGameTopics(
  explicit: boolean,
  all: boolean,
  status: InterestsStatus,
  interests: string[],
  favorites: FavoriteCollectionsInput = { status: "ready", collectionIds: [] },
): GameTopicResolution {
  if (explicit) return { mode: "explicit" };
  if (all) return { mode: "all" };
  if (status === "loading" || favorites.status === "loading") return { mode: "loading" };
  if (status === "error" || favorites.status === "error") return { mode: "error" };
  const topics = mergeTopics([], interests.filter(isTopicPath));
  const collectionIds = [...new Set(favorites.collectionIds.map(id => id.trim().toLowerCase()).filter(Boolean))];
  if (collectionIds.length) return { mode: "favorites", topics, collectionIds };
  return topics.length ? { mode: "topics", topics } : { mode: "all", byDefault: true };
}

/** Whether a resolution is the default all-topics visit that the startup collection may replace. */
export function isDefaultVisit(resolution: GameTopicResolution): boolean {
  return resolution.mode === "all" && resolution.byDefault === true;
}

/**
 * The startup collection lookup: still pending, unusable (null setting, failed request or fewer than GAME_MIN_ITEMS
 * playable items), or ready to play.
 */
export type StartupLookup =
  | { status: "pending" }
  | { status: "none" }
  | { status: "ready"; collectionId: string; name: string | null };

/** Replaces only the default visit; every other resolution ignores the startup collection (#1013). */
export function applyStartupCollection(resolution: GameTopicResolution, lookup: StartupLookup): GameTopicResolution {
  if (!isDefaultVisit(resolution)) return resolution;
  if (lookup.status === "pending") return { mode: "startupLoading" };
  if (lookup.status === "none") return resolution;
  return { mode: "startup", collectionId: lookup.collectionId, name: lookup.name };
}
