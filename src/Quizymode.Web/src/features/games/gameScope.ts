import { categoryNameToSlug } from "@/utils/categorySlug";
import { collectionNameToSlug } from "@/utils/collectionPath";

export type GameScope =
  | { kind: "topics"; topics: readonly string[]; search?: string }
  /** Saved topics plus favorite collections at the default `/games` URLs (#1018); `topics` may be empty. */
  | { kind: "favorites"; topics: readonly string[]; collectionIds: readonly string[]; search?: string }
  | { kind: "collection"; collectionId: string; collectionName?: string | null; search?: string }
  /** The admin-chosen startup collection played at the default `/games` URLs (#1013); bests share the collection key. */
  | { kind: "startup"; collectionId: string; collectionName?: string | null; search?: string }
  | {
      kind: "category";
      category: string;
      navigationKeywords: readonly string[];
      filterKeywords: readonly string[];
      search?: string;
    }
  | { kind: "global"; filterKeywords: readonly string[]; search?: string };

/**
 * Query string for the games link from a category quiz (#768). `nav` is included only when the quiz URL
 * had it, so a keywords-only quiz keeps its keywords-only link, as before.
 */
export function gameScopeSearch(input: {
  hasExplicitNav: boolean;
  navigationKeywords: readonly string[];
  keywords: readonly string[];
}): string {
  const parts: string[] = [];
  if (input.hasExplicitNav) parts.push(`nav=${input.navigationKeywords.join(",")}`);
  if (input.keywords.length > 0) parts.push(`keywords=${input.keywords.join(",")}`);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

/** Identifies a scope for best times; the raw query string is not part of it. */
export function gameScopeKey(scope: GameScope): string {
  if (scope.kind === "topics") return `topics:${[...new Set(scope.topics)].sort().join(",")}`;
  // Never `collection:{id}`: a favorites union is its own scope even with one collection and no topics (#1018).
  if (scope.kind === "favorites") {
    const topics = [...new Set(scope.topics)].sort().join(",");
    const collections = [...new Set(scope.collectionIds.map(id => id.toLowerCase()))].sort().join(",");
    return `favorites:${topics}|${collections}`;
  }
  if (scope.kind === "collection" || scope.kind === "startup") return `collection:${scope.collectionId}`;
  if (scope.kind === "category") {
    return `category:${scope.category.toLowerCase()}|nav=${scope.navigationKeywords.join(",")}|kw=${scope.filterKeywords.join(",")}`;
  }
  return `global|kw=${scope.filterKeywords.join(",")}`;
}

/** `/games` (hub) or `/games/{gameId}` for the scope; the query string passes through as Learn's does. */
export function buildGamePath(scope: GameScope, gameId?: string): string {
  const base = gameId ? `/games/${gameId}` : "/games";
  const search = scope.search ?? "";
  if (scope.kind === "collection") {
    const slug = scope.collectionName ? `/${collectionNameToSlug(scope.collectionName)}` : "";
    return `${base}/collections/${scope.collectionId}${slug}${search}`;
  }
  if (scope.kind === "category") return `${base}/${categoryNameToSlug(scope.category)}${search}`;
  return `${base}${search}`;
}

/**
 * Analytics context id: `{gameId}:collection:{guid}`, `{gameId}:category:{slug}`, `{gameId}:topics`, `{gameId}:favorites`
 * or `{gameId}:global` (never item text).
 */
export function gameContextId(gameId: string, scope: GameScope): string {
  if (scope.kind === "favorites") return `${gameId}:favorites`;
  if (scope.kind === "collection" || scope.kind === "startup") return `${gameId}:collection:${scope.collectionId}`;
  if (scope.kind === "category") {
    const base = `${gameId}:category:${categoryNameToSlug(scope.category)}`;
    const refined = scope.navigationKeywords[0] ? `${base}:${scope.navigationKeywords[0]}` : base;
    return refined.length <= 100 ? refined : base;
  }
  if (scope.kind === "topics") {
    const paths = scope.topics.map(path => path.split("/"));
    const first = paths[0];
    if (first && paths.every(path => path[0] === first[0] && path[1] === first[1]))
      return gameContextId(gameId, { kind: "category", category: first[0], navigationKeywords: first.slice(1), filterKeywords: [] });
    return `${gameId}:topics`;
  }
  return `${gameId}:global`;
}
