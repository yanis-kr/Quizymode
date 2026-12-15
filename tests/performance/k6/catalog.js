// The versioned workload: pure data and request builders, shared by the k6 script and the Node launcher (rate-limit math).
// Bump WORKLOAD_VERSION whenever an entry, weight or query changes, so baselines are only compared like for like.
export const WORKLOAD_VERSION = 2;

/** Rate limits the workload must respect (src/.../RateLimitingExtensions.cs, RateLimitSettings.cs), per minute per partition. */
export const RATE_LIMITS = Object.freeze({ globalPerMinute: 2400, searchPerMinute: 120, largePagePer10Minutes: 60 });

/** The search limit per minute the run may assume: the default, or the raised RateLimits:Search of a disposable Development stack (#1006). */
export function searchLimitPerMinute(raisedLimit) {
  return Number.isInteger(raisedLimit) && raisedLimit > 0 ? raisedLimit : RATE_LIMITS.searchPerMinute;
}

/** @type {ReadonlyArray<{key:string, weight:number, auth:boolean, smokeOnly:boolean, large:boolean, check:string, search:boolean}>} */
export const ENTRIES = Object.freeze([
  { key: "categories", weight: 8, check: "categories" },
  { key: "taxonomy", weight: 4, check: "taxonomy" },
  { key: "featured", weight: 4, check: "featured" },
  { key: "items_p10", weight: 10, check: "itemsCategory" },
  { key: "items_p25", weight: 6, check: "itemsCategory" },
  { key: "items_p50", weight: 4, check: "itemsCategory" },
  { key: "items_nav", weight: 6, check: "itemsNav" },
  { key: "items_keyword", weight: 6, check: "itemsKeyword" },
  { key: "items_random", weight: 6, check: "itemsRandom" },
  { key: "item_by_id", weight: 10, check: "itemById" },
  { key: "search", weight: 6, check: "search", search: true },
  { key: "collections_discover", weight: 4, check: "discover" },
  { key: "collection_detail", weight: 4, check: "collectionDetail" },
  { key: "collection_items", weight: 4, check: "collectionItems" },
  { key: "my_collections", weight: 6, check: "myCollections", auth: true },
  { key: "daily_questions", weight: 4, check: "dailyQuestions" },
  { key: "items_large", weight: 0, check: "itemsLarge", smokeOnly: true, large: true },
].map((e) => Object.freeze({ auth: false, smokeOnly: false, large: false, search: false, ...e })));

/** Entries for a profile. Smoke includes the one large-page probe except against production; other profiles skip smoke-only entries. */
export function entriesFor(profile, { production = false } = {}) {
  return ENTRIES.filter((e) => (profile === "smoke" ? !(e.large && production) : !e.smokeOnly));
}

export function totalWeight(entries) {
  return entries.reduce((sum, e) => sum + e.weight, 0);
}

/** Deterministic weighted pick: the same iteration number always runs the same entry, so a run is repeatable. */
export function pickEntry(entries, n) {
  const total = totalWeight(entries);
  let slot = n % total;
  for (const e of entries) {
    if (slot < e.weight) return e;
    slot -= e.weight;
  }
  return entries[0];
}

/** Request for one entry. `n` is the iteration number; it only varies the item id. */
export function buildRequest(entry, fx, n = 0) {
  const trivia = fx.category.slug;
  const q = (query) => ({ path: "/items", query });
  switch (entry.key) {
    case "categories": return { path: "/categories", query: {} };
    case "taxonomy": return { path: "/taxonomy", query: {} };
    case "featured": return { path: "/featured", query: {} };
    case "items_p10": return q({ category: trivia, page: 1, pageSize: 10 });
    case "items_p25": return q({ category: trivia, page: 1, pageSize: 25 });
    case "items_p50": return q({ category: trivia, page: 1, pageSize: 50 });
    case "items_nav": return q({ category: trivia, nav: fx.nav.l1, page: 1, pageSize: 10 });
    case "items_keyword": return q({ category: trivia, keywords: fx.keyword.name, page: 1, pageSize: 10 });
    case "items_random": return q({ category: trivia, isRandom: true, page: 1, pageSize: 10 });
    case "items_large": return q({ page: 1, pageSize: 150 });
    case "item_by_id": {
      const item = fx.items[n % fx.items.length];
      return { path: `/items/${item.id}`, query: {}, itemId: item.id };
    }
    case "search": return { path: "/search", query: { q: fx.search.term } };
    case "collections_discover": return { path: "/collections/discover", query: { q: fx.publicCollection.name } };
    case "collection_detail": return { path: `/collections/${fx.publicCollection.id}`, query: {} };
    case "collection_items": return q({ collectionId: fx.publicCollection.id, page: 1, pageSize: 50 });
    case "my_collections": return { path: "/collections", query: {} };
    case "daily_questions": {
      const h = dailyHistory(fx);
      return { path: "/daily-questions", query: { seen: h.seen, answered: h.answered } };
    }
    default: throw new Error(`unknown workload entry ${entry.key}`);
  }
}

export function toQueryString(query) {
  const parts = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length === 0 ? "" : `?${parts.join("&")}`;
}

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * The compact id history of GET /daily-questions (DailyQuestionHistory.cs): each GUID reduced to the last 8 hex digits of its
 * canonical form (4 bytes, big-endian), as unpadded Base64URL. Pure JS because k6 has no Buffer; 200 ids give 1,067 characters.
 */
export function encodeHistory(guids) {
  const bytes = [];
  for (const g of guids) {
    const hex = String(g).replace(/-/g, "").toLowerCase().slice(24);
    if (!/^[0-9a-f]{8}$/.test(hex)) throw new Error("not a GUID");
    for (let i = 0; i < 8; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const left = bytes.length - i;
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
    if (left > 1) out += B64URL[(n >> 6) & 63];
    if (left > 2) out += B64URL[n & 63];
  }
  return out;
}

/**
 * The `seen` and `answered` lists of the daily_questions entry. The local launcher sets them from the provisioned pool
 * (fx.runtime.dailyQuestions); otherwise they come from the manifest items (40 each: real catalog ids, never a write).
 */
export function dailyHistory(fx) {
  const set = fx.runtime?.dailyQuestions;
  if (set?.seen && set?.answered) return { seen: set.seen, answered: set.answered };
  const ids = fx.items.map((i) => i.id);
  return { seen: encodeHistory(ids.slice(0, 40)), answered: encodeHistory(ids.slice(40, 80)) };
}
