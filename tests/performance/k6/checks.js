// Pure content predicates (no k6 imports) so Node unit tests and the k6 workload share one implementation.
// Every predicate returns an array of short failure codes. Codes never contain response content (AC 7.12.x).

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lower = (v) => (typeof v === "string" ? v.toLowerCase() : "");
const itemById = (fx) => new Map(fx.items.map((i) => [i.id, i]));

/** Shared shape of GET /items pages: bounds, counts and per-item category/keyword filters. */
function itemsPage(json, req, fx, rules = {}) {
  const out = [];
  if (!isObject(json) || !Array.isArray(json.items)) return ["items-shape"];
  const size = Number(req.query.pageSize ?? 10);
  const page = Number(req.query.page ?? 1);
  if (json.items.length > size) out.push("page-over-size");
  if (json.pageSize !== size) out.push("page-size-echo");
  if (json.page !== page) out.push("page-echo");
  if (!Number.isInteger(json.totalCount) || json.totalCount < json.items.length) out.push("total-count");
  if (Number.isInteger(json.totalCount) && json.totalPages !== Math.ceil(json.totalCount / size)) out.push("total-pages");
  if (rules.exactTotal !== undefined && json.totalCount !== rules.exactTotal) out.push("total-count-fixture");
  if (rules.minItems !== undefined && json.items.length < Math.min(rules.minItems, size)) out.push("too-few-items");
  const known = itemById(fx);
  const seen = new Set();
  for (const item of json.items) {
    if (!isObject(item) || typeof item.id !== "string" || typeof item.question !== "string" || typeof item.correctAnswer !== "string"
      || !Array.isArray(item.incorrectAnswers)) { out.push("item-shape"); continue; }
    if (seen.has(item.id)) out.push("duplicate-item");
    seen.add(item.id);
    if (rules.category && lower(item.category) !== lower(rules.category)) out.push("category-filter");
    if (rules.keyword && !(Array.isArray(item.keywords) && item.keywords.some((k) => lower(k?.name) === lower(rules.keyword)))) out.push("keyword-filter");
    if (rules.closedWorld) {
      const f = known.get(item.id);
      if (!f) out.push("item-not-in-fixture");
      else if (f.question !== item.question) out.push("item-content");
      else if (rules.fixtureFilter && !rules.fixtureFilter(f)) out.push("fixture-filter");
    }
  }
  return [...new Set(out)];
}

export const checks = {
  categories(json, _req, fx) {
    if (!isObject(json) || !Array.isArray(json.categories)) return ["categories-shape"];
    const row = json.categories.find((c) => lower(c?.category) === lower(fx.category.slug));
    if (!row) return ["fixture-category-missing"];
    return Number.isInteger(row.count) && row.count >= fx.category.itemCount ? [] : ["fixture-category-count"];
  },
  taxonomy(json, _req, fx) {
    if (!isObject(json) || !Array.isArray(json.categories)) return ["taxonomy-shape"];
    const row = json.categories.find((c) => lower(c?.slug) === lower(fx.category.slug));
    if (!row) return ["fixture-category-missing"];
    if (!Array.isArray(row.groups) || !row.groups.some((g) => lower(g?.slug) === lower(fx.nav.l1))) return ["fixture-nav-missing"];
    return [];
  },
  featured(json) {
    return isObject(json) && Array.isArray(json.sets) && Array.isArray(json.collections) ? [] : ["featured-shape"];
  },
  itemsCategory(json, req, fx) {
    return itemsPage(json, req, fx, { category: fx.category.slug, closedWorld: true, minItems: fx.category.itemCount });
  },
  itemsNav(json, req, fx) {
    return itemsPage(json, req, fx, {
      category: fx.category.slug, closedWorld: true, minItems: fx.nav.itemCount, exactTotal: fx.nav.itemCount,
      fixtureFilter: (f) => f.nav1 === fx.nav.l1,
    });
  },
  itemsKeyword(json, req, fx) {
    return itemsPage(json, req, fx, {
      category: fx.category.slug, keyword: fx.keyword.name, closedWorld: true, minItems: fx.keyword.itemCount, exactTotal: fx.keyword.itemCount,
      fixtureFilter: (f) => f.keywords.includes(fx.keyword.name),
    });
  },
  // Random pages are validated against the fixture and filters only; two samples need not differ.
  itemsRandom(json, req, fx) {
    return itemsPage(json, req, fx, { category: fx.category.slug, closedWorld: true, minItems: fx.category.itemCount });
  },
  itemsLarge(json, req, fx) {
    return itemsPage(json, req, fx, { closedWorld: false, minItems: 1 });
  },
  itemById(json, req, fx) {
    const f = itemById(fx).get(req.itemId);
    if (!isObject(json) || typeof json.id !== "string") return ["item-shape"];
    if (!f || json.id !== f.id) return ["item-id"];
    if (json.question !== f.question) return ["item-content"];
    return lower(json.category) === lower(f.category) ? [] : ["item-category"];
  },
  search(json, _req, fx) {
    const items = json?.groups?.items?.results;
    if (!isObject(json) || !Array.isArray(items)) return ["search-shape"];
    return items.some((i) => lower(i?.id) === lower(fx.search.itemId)) ? [] : ["search-fixture-missing"];
  },
  discover(json, _req, fx) {
    if (!isObject(json) || !Array.isArray(json.items)) return ["discover-shape"];
    const c = json.items.find((i) => lower(i?.id) === lower(fx.publicCollection.id));
    if (!c) return ["fixture-collection-missing"];
    return c.name === fx.publicCollection.name && c.itemCount === fx.publicCollection.itemIds.length ? [] : ["fixture-collection-content"];
  },
  collectionDetail(json, _req, fx) {
    if (!isObject(json) || typeof json.id !== "string") return ["collection-shape"];
    if (lower(json.id) !== lower(fx.publicCollection.id) || json.name !== fx.publicCollection.name) return ["fixture-collection-content"];
    return json.isPublic === true && json.itemCount === fx.publicCollection.itemIds.length ? [] : ["fixture-collection-count"];
  },
  collectionItems(json, req, fx) {
    const out = itemsPage(json, req, fx, { closedWorld: true, exactTotal: fx.publicCollection.itemIds.length, minItems: fx.publicCollection.itemIds.length });
    if (Array.isArray(json?.items)) {
      const want = new Set(fx.publicCollection.itemIds.map(lower));
      if (json.items.some((i) => !want.has(lower(i?.id)))) out.push("collection-member");
    }
    return [...new Set(out)];
  },
  // Five questions in slot order. With a provisioned pool (fx.runtime.dailyQuestions.slotItemIds) each must come from its slot's collection.
  dailyQuestions(json, _req, fx) {
    if (!isObject(json) || !Array.isArray(json.items)) return ["daily-shape"];
    if (json.items.length !== 5) return ["daily-count"];
    const out = [];
    const seen = new Set();
    const slots = fx.runtime?.dailyQuestions?.slotItemIds;
    json.items.forEach((item, i) => {
      if (!isObject(item) || typeof item.id !== "string" || typeof item.question !== "string" || typeof item.correctAnswer !== "string"
        || !Array.isArray(item.incorrectAnswers)) { out.push("item-shape"); return; }
      if (seen.has(item.id)) out.push("duplicate-item");
      seen.add(item.id);
      if (Array.isArray(slots) && !(slots[i] ?? []).some((id) => lower(id) === lower(item.id))) out.push("slot-order");
    });
    return [...new Set(out)];
  },
  myCollections(json, _req, fx) {
    if (!isObject(json) || !Array.isArray(json.collections)) return ["collections-shape"];
    const row = json.collections.find((c) => c?.name === fx.privateCollection.name
      && (!fx.runtime?.privateCollectionId || lower(c.id) === lower(fx.runtime.privateCollectionId)));
    if (!row) return ["fixture-private-collection-missing"];
    return row.isPublic === false && row.itemCount >= 1 ? [] : ["fixture-private-collection-content"];
  },
};

/**
 * Classifies one response. status 0 is a transport failure; an unexpected status is an HTTP failure; HTTP 200 with the wrong
 * content is a correctness failure (the case a plain status check would miss).
 */
export function classify(entry, status, bodyText, req, fx) {
  if (status === 0) return { cls: "transport", reasons: ["transport"] };
  if (status !== 200) return { cls: "http", reasons: [`status-${status}`] };
  let json;
  try { json = JSON.parse(bodyText); } catch { return { cls: "content", reasons: ["not-json"] }; }
  const reasons = checks[entry.check](json, req, fx);
  return reasons.length === 0 ? { cls: "ok", reasons: [] } : { cls: "content", reasons };
}
