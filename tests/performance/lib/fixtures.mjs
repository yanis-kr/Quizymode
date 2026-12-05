// Fixture manifest: verified (locally, before any traffic) and, for a disposable Development stack, provisioned in the launcher
// setup. The measured k6 workload never creates or mutates anything.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PERF_ADMIN_ID, PERF_USER_ID } from "./config.mjs";
import { request } from "./http.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const MANIFEST_PATH = path.join(here, "..", "fixtures", "manifest.json");
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function loadManifest(file = MANIFEST_PATH) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Internal consistency of the manifest. Returns a list of problems (empty when valid). */
export function verifyManifestShape(m) {
  const problems = [];
  const ids = new Set((m.items ?? []).map((i) => i.id));
  if (m.manifestVersion !== 1) problems.push("manifestVersion");
  if (!Array.isArray(m.items) || m.items.length === 0 || ids.size !== m.items.length) problems.push("items");
  if ((m.items ?? []).some((i) => !GUID.test(i.id) || !i.category || !i.question)) problems.push("item-fields");
  if (m.counts?.items !== m.items?.length) problems.push("counts.items");
  const inCategory = (m.items ?? []).filter((i) => i.category === m.category?.slug);
  if (inCategory.length !== m.category?.itemCount) problems.push("category.itemCount");
  if (inCategory.filter((i) => i.nav1 === m.nav?.l1).length !== m.nav?.itemCount) problems.push("nav.itemCount");
  if (inCategory.filter((i) => i.keywords.includes(m.keyword?.name)).length !== m.keyword?.itemCount) problems.push("keyword.itemCount");
  if (!ids.has(m.search?.itemId)) problems.push("search.itemId");
  const hit = (m.items ?? []).find((i) => i.id === m.search?.itemId);
  if (hit && !hit.question.toLowerCase().includes(String(m.search.term).toLowerCase())) problems.push("search.term");
  if (!GUID.test(m.publicCollection?.id ?? "") || !(m.publicCollection?.itemIds ?? []).every((id) => ids.has(id))) problems.push("publicCollection");
  if (!ids.has(m.privateCollection?.itemId) || !m.privateCollection?.name) problems.push("privateCollection");
  return problems;
}

/** Cross-checks the manifest against the checked-in seed source when the repo is present (a checkout always has it). */
export function verifyAgainstSeedSource(m, repoRoot) {
  const problems = [];
  const root = path.join(repoRoot, m.source.items);
  if (!fs.existsSync(root)) return ["seed-source-missing"];
  const found = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(".json")) {
        try {
          const data = JSON.parse(fs.readFileSync(p, "utf8"));
          if (Array.isArray(data)) for (const x of data) if (x?.itemId) found.set(x.itemId, x);
        } catch { /* not an item file */ }
      }
    }
  };
  walk(root);
  const selection = JSON.parse(fs.readFileSync(path.join(repoRoot, m.source.selection), "utf8"));
  const collection = JSON.parse(fs.readFileSync(path.join(repoRoot, m.source.collection), "utf8"));
  if ([...selection.itemIds].sort().join() !== m.items.map((i) => i.id).sort().join()) problems.push("selection-drift");
  if (collection.collectionId !== m.publicCollection.id || collection.name !== m.publicCollection.name
    || [...collection.itemIds].sort().join() !== [...m.publicCollection.itemIds].sort().join()) problems.push("collection-drift");
  for (const item of m.items) {
    const src = found.get(item.id);
    if (!src || src.category !== item.category || src.question !== item.question) { problems.push("item-drift"); break; }
  }
  return problems;
}

/** Verifies the manifest before traffic; throws with problem codes only. */
export function verifyFixtures(m, repoRoot) {
  const problems = [...verifyManifestShape(m), ...(repoRoot ? verifyAgainstSeedSource(m, repoRoot) : [])];
  if (problems.length > 0) throw new Error(`fixture manifest failed verification: ${[...new Set(problems)].join(", ")}`);
}

/**
 * Local-only setup against a disposable Development stack with the DevTest scheme: creates the perf-user's private fixture
 * collection and flags perf-user internal. Runs outside the measured workload. Returns runtime fixtures (collection id).
 */
export async function provisionLocalFixtures(config, manifest, { userHeader, adminHeader }) {
  const base = { insecureTls: config.target.insecureTls, runId: config.runId };
  const origin = config.target.origin;
  const call = (header, method, p, extra = {}) => request(origin, { method, path: p, headers: { Authorization: header }, ...base, ...extra });
  const fail = (step, res) => { throw new Error(`fixture setup failed at ${step} (HTTP ${res.status})`); };

  let list = await call(userHeader, "GET", "/collections");
  if (list.status !== 200) fail("list collections", list);
  let mine = (JSON.parse(list.text).collections ?? []).find((c) => c.name === manifest.privateCollection.name);
  if (!mine) {
    const created = await call(userHeader, "POST", "/collections", { body: { name: manifest.privateCollection.name, description: "k6 performance fixture", isPublic: false, isDiscoverable: false } });
    if (created.status !== 201) fail("create collection", created);
    mine = JSON.parse(created.text);
  }
  const added = await call(userHeader, "POST", `/collections/${mine.id}/items`, { body: { itemId: manifest.privateCollection.itemId } });
  if (![200, 201, 400, 409].includes(added.status)) fail("add item", added);
  list = await call(userHeader, "GET", "/collections");
  mine = (JSON.parse(list.text).collections ?? []).find((c) => c.id === mine.id);
  if (!mine || mine.itemCount < 1 || mine.isPublic) throw new Error("fixture setup failed: private collection is not ready");

  const users = await call(adminHeader, "GET", "/admin/users", { query: { search: PERF_USER_ID, includeInternal: true, pageSize: 100 } });
  if (users.status !== 200) fail("find perf user", users);
  const user = (JSON.parse(users.text).users ?? []).find((u) => u.name === PERF_USER_ID);
  if (!user) throw new Error("fixture setup failed: perf user not found");
  const flagged = await call(adminHeader, "PUT", `/admin/users/${user.id}/internal`, { body: { isInternal: true } });
  if (flagged.status !== 200) fail("flag internal", flagged);
  return { privateCollectionId: mine.id, perfUserInternal: true };
}

export const devTestHeader = (userId, admin = false) => `DevTest ${userId}${admin ? " admin" : ""}`;
export { PERF_ADMIN_ID, PERF_USER_ID };
