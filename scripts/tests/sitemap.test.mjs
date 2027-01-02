// Tests for #723: the sitemap built by the web build (one writer). Repo data, injected dates: some builds use shallow
// clones, so no test asserts a git date of this repo.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildSitemap } from "../../src/Quizymode.Web/scripts/generate-sitemap.mjs";
import {
  collectionNameToSlug,
  createGitLastMod,
  loadPromotedScopes,
  loadPublicCollections,
  loadSeedItems,
} from "../../src/Quizymode.Web/scripts/seo-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const taxonomyText = read("docs", "quizymode_taxonomy.yaml");
const seedItems = loadSeedItems(root);
const collections = loadPublicCollections(root);
const promoted = loadPromotedScopes(path.join(root, "src", "Quizymode.Web"));

const pathsOf = (xml) =>
  [...xml.matchAll(/<loc>https:\/\/www\.quizymode\.com([^<]*)<\/loc>/g)].map((match) => match[1]);
const build = (overrides = {}) =>
  buildSitemap({ taxonomyText, seedItems, collections, promoted, lastMod: () => "2026-01-02", ...overrides });
const paths = pathsOf(build());

const publicCounts = new Map();
for (const { item } of seedItems) {
  if (item.isPrivate === true) continue;
  const topic = `/categories/${item.category}/${item.navigationKeyword1}/${item.navigationKeyword2}`;
  publicCounts.set(topic, (publicCounts.get(topic) ?? 0) + 1);
}

test("#723 AC3: every address the generator listed at the source commit is still listed, once each", () => {
  const before = JSON.parse(read("scripts", "tests", "fixtures", "sitemap-source-commit-paths.json"));
  assert.ok(before.length > 100);
  const listed = new Set(paths);
  // Topic groups without a public seed item are left out since AC 5.2.73.
  const groups = new Set([...publicCounts.keys()].map((topic) => topic.split("/").slice(0, 4).join("/")));
  const emptyGroup = (p) => /^\/categories\/[^/]+\/[^/]+$/.test(p) && !groups.has(p);
  assert.deepEqual(before.filter((p) => !listed.has(p) && !emptyGroup(p)), []);
  assert.deepEqual(paths.filter(emptyGroup), []);
  assert.equal(listed.size, paths.length);
});

test("#723 AC3: topics with 40 or more public items and both promoted pages are listed, smaller topics are not", () => {
  const topics = paths.filter((p) => /^\/categories\/[^/]+\/[^/]+\/[^/]+$/.test(p));
  assert.ok(topics.includes("/categories/exams/aws/saa-c03"));
  assert.ok(topics.includes("/categories/exams/aws/aif-c01"));
  assert.ok(topics.includes("/categories/exams/anthropic/ccar-f"));
  const promotedPaths = promoted.map((entry) => `/categories/${entry.scope}`);
  for (const topic of topics) {
    assert.ok(promotedPaths.includes(topic) || publicCounts.get(topic) >= 40, `${topic} has fewer than 40 items`);
  }

  // Every large enough topic whose slugs the taxonomy has: the indent-8 keys of the YAML under their parents.
  const taxonomyTopics = new Set();
  const stack = [];
  for (const line of taxonomyText.split(/\r?\n/)) {
    const match = /^( *)([^\s#:][^:]*):/.exec(line);
    if (!match) continue;
    stack[match[1].length] = match[2].trim();
    if (match[1].length === 8) taxonomyTopics.add(`/categories/${stack[0]}/${stack[4]}/${stack[8]}`);
  }
  const expected = [...publicCounts].filter(([topic, count]) => count >= 40 && taxonomyTopics.has(topic));
  assert.ok(expected.length >= 40);
  assert.deepEqual(expected.filter(([topic]) => !topics.includes(topic)), []);
  assert.deepEqual(topics.filter((topic) => !taxonomyTopics.has(topic)), []);
});

test("#723 AC3: the threshold counts public items and unknown taxonomy slugs are left out", () => {
  const items = (category, nav1, nav2, count, extra = {}) =>
    Array.from({ length: count }, (_, i) => ({
      file: "data/seed-source/items/x.json",
      item: { itemId: `${nav2}-${i}`, category, navigationKeyword1: nav1, navigationKeyword2: nav2, ...extra },
    }));
  const xml = build({
    taxonomyText: "exams:\n  keywords:\n    aws:\n      keywords:\n        big: Big\n        small: Small\n        hidden: Hidden\n",
    seedItems: [
      ...items("exams", "aws", "big", 40),
      ...items("exams", "aws", "small", 39),
      ...items("exams", "aws", "hidden", 40, { isPrivate: true }),
      ...items("exams", "aws", "unknown", 50),
    ],
    collections: [],
    promoted: [],
  });
  assert.deepEqual(
    pathsOf(xml).filter((p) => p.startsWith("/categories/")),
    ["/categories/exams", "/categories/exams/aws", "/categories/exams/aws/big"],
  );
});

test("#723 AC3: a promoted scope is listed even with fewer than 40 items", () => {
  const item = { itemId: "i1", category: "exams", navigationKeyword1: "aws", navigationKeyword2: "small" };
  const xml = build({
    taxonomyText: "exams:\n  keywords:\n    aws:\n      keywords:\n        small: Small\n",
    seedItems: [{ file: "data/seed-source/items/x.json", item }],
    collections: [],
    promoted: [{ scope: "exams/aws/small" }],
  });
  assert.ok(pathsOf(xml).includes("/categories/exams/aws/small"));
});

test("#723 AC3: public collections with 10 or more questions are listed with the in-app address", () => {
  const listed = paths.filter((p) => p.startsWith("/collections/"));
  assert.ok(listed.includes("/collections/13a16730-649b-4adc-a2b3-fee79a5a8393/genai+exams"), "counted by keywordPaths");
  const home = collections.find(({ file }) => file.endsWith("home-sample.json")).collection;
  assert.ok((home.itemIds ?? []).length < 10);
  assert.ok(!listed.some((p) => p.includes(home.collectionId)));
  assert.equal(collectionNameToSlug("Sounds fake, but it's true!"), "sounds+fake+but+it+s+true");
  assert.equal(collectionNameToSlug("Café"), "cafe");
});

test("#723 AC3: a collection's count is the union of its itemIds and the public items under its keywordPaths", () => {
  const item = (i, extra = {}) => ({
    file: "f.json",
    item: { itemId: `i${i}`, category: "exams", navigationKeyword1: "aws", navigationKeyword2: "x", ...extra },
  });
  const collection = (id, itemIds, keywordPaths) => ({
    file: `${id}.json`,
    collection: { collectionId: id, name: id, itemIds, keywordPaths },
  });
  const xml = build({
    seedItems: [...Array.from({ length: 6 }, (_, i) => item(i)), item(99, { isPrivate: true })],
    collections: [
      // 6 by path plus 4 other ids is 10.
      collection("ten", ["a", "b", "c", "d"], [{ category: "exams", keyword1: "aws" }]),
      // The same item twice counts once, and the private item does not count: 6 + 3 is 9.
      collection("nine", ["i0", "a", "b", "c"], [{ category: "exams", keyword1: "aws", keyword2: "x" }]),
    ],
    promoted: [],
  });
  assert.deepEqual(pathsOf(xml).filter((p) => p.startsWith("/collections/")), ["/collections/ten/ten"]);
});

test("#723 AC3: dates come from lastMod for the files of each entry, else today", () => {
  const xml = build({
    lastMod: (files) => (files.some((file) => file.includes("exams.aws.aif-c01")) ? "2025-05-05" : ""),
    today: "2030-01-01",
  });
  const entry = (p) => new RegExp(`<loc>https://www\\.quizymode\\.com${p}</loc>\\s*<lastmod>([^<]+)<`).exec(xml)[1];
  assert.equal(entry("/categories/exams/aws/aif-c01"), "2025-05-05");
  assert.equal(entry("/about"), "2030-01-01");
});

test("#723 AC1: git dates are the newest commit date of the asked files or folders", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "qm-lastmod-repo-"));
  const git = (args, date) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=none", ...args],
      { cwd: folder, stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } },
    );
  const commit = (file, text, date) => {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
    git(["add", file], date);
    git(["commit", "-q", "-m", file], date);
  };
  try {
    git(["init", "-q"]);
    commit("data/a.json", "1", "2020-03-04T12:00:00Z");
    commit("data/b.json", "1", "2021-05-06T12:00:00Z");
    commit("other.txt", "1", "2022-07-08T12:00:00Z");
    const lastMod = createGitLastMod(folder, ["data"]);
    assert.equal(lastMod(["data/a.json"]), "2020-03-04");
    assert.equal(lastMod(["data/b.json"]), "2021-05-06");
    assert.equal(lastMod(["data/a.json", "data/b.json"]), "2021-05-06");
    assert.equal(lastMod(["data"]), "2021-05-06");
    commit("data/a.json", "2", "2023-09-10T12:00:00Z");
    assert.equal(createGitLastMod(folder, ["data"])(["data/a.json"]), "2023-09-10");
    assert.equal(lastMod(["data/missing.json"]), new Date().toISOString().slice(0, 10));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("#723 AC3: git dates fall back to today outside a repository", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "qm-lastmod-"));
  try {
    assert.equal(createGitLastMod(folder)(["data/seed-source"]), new Date().toISOString().slice(0, 10));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("#723 AC3: build_item_registry.py no longer writes the sitemap", () => {
  for (const script of ["build_item_registry.py", "seed_source_common.py"]) {
    assert.doesNotMatch(read("scripts", script), /write_sitemap|SITEMAP_PATH|sitemap\.xml/, script);
  }
});
