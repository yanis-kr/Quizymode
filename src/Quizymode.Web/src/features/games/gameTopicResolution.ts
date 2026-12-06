import { isTopicPath, mergeTopics } from "@/features/interests/topicPaths";
import type { InterestsStatus } from "@/features/interests/useInterests";

export type GameTopicResolution =
  | { mode: "explicit" }
  /** `byDefault`: no topics are chosen, the URL names no scope and no usable startup collection is set (AC 3.20.29). */
  | { mode: "all"; byDefault?: boolean }
  | { mode: "topics"; topics: string[] }
  /** The admin-chosen startup collection for a visitor with no topics, no scope and no `?all=1` (#1013). */
  | { mode: "startup"; collectionId: string; name: string | null }
  /** `startupLoading`: the default visit is waiting for GET /games/startup or its collection items (#1013). */
  | { mode: "loading" | "error" | "startupLoading" };

/** Inference must never broaden an explicit preference. */
export function resolveGameTopics(explicit: boolean, all: boolean, status: InterestsStatus, interests: string[]): GameTopicResolution {
  if (explicit) return { mode: "explicit" };
  if (all) return { mode: "all" };
  if (status === "loading") return { mode: "loading" };
  if (status === "error") return { mode: "error" };
  const topics = mergeTopics([], interests.filter(isTopicPath));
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
