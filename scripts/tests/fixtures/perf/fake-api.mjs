// Fake Quizymode API for the launcher tests: records every request (method, path, user agent, run id, auth scheme only).
import fs from "node:fs";
import http from "node:http";

const manifest = JSON.parse(fs.readFileSync(new URL("../../../../tests/performance/fixtures/manifest.json", import.meta.url), "utf8"));
const itemJson = (f) => ({ id: f.id, category: f.category, question: f.question, correctAnswer: "a", incorrectAnswers: ["b"], keywords: f.keywords.map((name) => ({ name })) });

/** Correct read responses for the workload, built from the manifest. `corrupt` returns HTTP 200 with the wrong category. */
function contentFor(url, state, corrupt) {
  const q = (name) => url.searchParams.get(name);
  const trivia = manifest.items.filter((i) => i.category === manifest.category.slug);
  const page = (list, size) => ({ items: list.slice(0, size).map(itemJson).map((i) => (corrupt ? { ...i, category: "wrong" } : i)), totalCount: list.length, page: 1, pageSize: size, totalPages: Math.ceil(list.length / size) });
  const col = manifest.publicCollection;
  switch (true) {
    case url.pathname === "/categories": return { categories: [{ category: manifest.category.slug, count: manifest.category.itemCount }] };
    case url.pathname === "/taxonomy": return { categories: [{ slug: manifest.category.slug, groups: [{ slug: manifest.nav.l1 }] }] };
    case url.pathname === "/featured": return { sets: [], collections: [] };
    case url.pathname === "/items" && q("collectionId") !== null: return page(col.itemIds.map((id) => manifest.items.find((i) => i.id === id)), Number(q("pageSize")));
    case url.pathname === "/items" && q("keywords") !== null: return page(trivia.filter((i) => i.keywords.includes(q("keywords"))), Number(q("pageSize")));
    case url.pathname === "/items" && q("nav") !== null: return page(trivia.filter((i) => i.nav1 === q("nav")), Number(q("pageSize")));
    case url.pathname === "/items" && q("category") !== null: return page(trivia, Number(q("pageSize")));
    case url.pathname === "/items": return page(manifest.items, Number(q("pageSize")));
    case url.pathname.startsWith("/items/"): return itemJson(manifest.items.find((i) => i.id === url.pathname.slice(7)));
    case url.pathname === "/search": return { groups: { items: { results: [{ id: manifest.search.itemId }] } } };
    case url.pathname === "/collections/discover": return { items: [{ id: col.id, name: col.name, itemCount: col.itemIds.length }] };
    case url.pathname === `/collections/${col.id}`: return { id: col.id, name: col.name, isPublic: true, itemCount: col.itemIds.length };
    case url.pathname === "/collections": return { collections: state.collection ? [state.collection] : [] };
    case url.pathname === "/daily-questions": return state.pool ? { items: state.pool.slots.map((ids, i) => ({ id: corrupt ? ids[1] : ids[0], question: `q${i}`, correctAnswer: "a", incorrectAnswers: ["b"], collections: [] })) } : null;
    default: return null;
  }
}

export async function startFakeApi({ healthy = true, content = false, corrupt = false } = {}) {
  const log = [];
  const state = { collection: null, internal: false, pool: null };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      log.push({ method: req.method, path: url.pathname, ua: req.headers["user-agent"], runId: req.headers["x-run-id"], auth: String(req.headers.authorization ?? "").split(" ")[0] });
      const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
      if (url.pathname === "/health") return healthy ? (res.writeHead(200), res.end("Healthy")) : (res.writeHead(503), res.end("Unhealthy"));
      if (content && req.method === "GET") { const body = contentFor(url, state, corrupt); if (body) return json(200, body); }
      const admin = /admin/.test(String(req.headers.authorization ?? ""));
      // The admin setup builds the daily pool: items, one collection per slot, the slot assignment (state.pool).
      if (admin && url.pathname === "/items/bulk" && req.method === "POST") {
        const n = JSON.parse(Buffer.concat(chunks).toString()).items.length;
        state.poolBatches = (state.poolBatches ?? 0) + 1;
        const ids = Array.from({ length: n }, (_, i) => `${String(state.poolBatches).padStart(4, "0")}${String(i).padStart(4, "0")}-0000-4000-8000-0000${String(state.poolBatches).padStart(4, "0")}${String(i).padStart(4, "0")}`);
        state.pendingIds = ids;
        return json(200, { totalRequested: n, createdCount: n, createdItemIds: ids });
      }
      if (admin && url.pathname === "/collections" && req.method === "POST") return json(201, { id: `33333333-3333-4333-8333-33333333333${(state.poolBatches ?? 0) % 10}` });
      if (admin && /^\/collections\/[^/]+\/items\/bulk$/.test(url.pathname)) { state.poolSlots = [...(state.poolSlots ?? []), state.pendingIds]; return json(200, { addedCount: state.pendingIds.length }); }
      if (admin && /^\/admin\/starter-quiz\/slots\/\d$/.test(url.pathname) && req.method === "PUT") { state.pool = { slots: state.poolSlots }; return json(200, {}); }
      if (url.pathname === "/daily-questions" && req.method === "GET" && state.pool) return json(200, contentFor(url, state, corrupt));
      if (url.pathname === "/collections" && req.method === "GET") return json(200, { collections: state.collection ? [state.collection] : [] });
      if (url.pathname === "/collections" && req.method === "POST") {
        state.collection = { id: "11111111-1111-4111-8111-111111111111", name: JSON.parse(Buffer.concat(chunks).toString()).name, isPublic: false, itemCount: 0 };
        return json(201, state.collection);
      }
      if (/^\/collections\/[^/]+\/items$/.test(url.pathname) && req.method === "POST") { state.collection.itemCount = 1; return json(201, {}); }
      if (url.pathname === "/admin/users") return json(200, { users: [{ id: "22222222-2222-4222-8222-222222222222", name: "perf-user" }] });
      if (/^\/admin\/users\/[^/]+\/internal$/.test(url.pathname)) { state.internal = true; return json(200, { isInternal: true }); }
      return json(404, {});
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, log, state, close: () => new Promise((resolve) => server.close(resolve)) };
}
