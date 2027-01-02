// Writes public/sitemap.xml before vite build. The only sitemap writer in the repo (#723, AC 5.2.20).
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SITE_URL,
  collectionNameToSlug,
  createGitLastMod,
  escapeHtml,
  isPublic,
  loadPromotedScopes,
  loadPublicCollections,
  loadSeedItems,
  today as currentDay,
  topicScope,
} from "./seo-data.mjs";

const WEB_ROOT = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(WEB_ROOT, "..", "..");
const TAXONOMY_REPO_PATH = "docs/quizymode_taxonomy.yaml";
const SITEMAP_PATH = resolve(WEB_ROOT, "public", "sitemap.xml");

/** A topic page is listed from this many public seed items; a collection from the smaller number. */
const MIN_TOPIC_ITEMS = 40;
const MIN_COLLECTION_ITEMS = 10;

function parseTaxonomy(yamlText) {
  const categories = [];
  let currentCategory = null;
  let currentL1 = null;
  let inCategoryKeywords = false;
  let inL1Keywords = false;

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.replace(/\t/g, "    ");
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const match = /^([^:]+):(.*)$/.exec(trimmed);
    if (!match) {
      continue;
    }

    const indent = line.length - line.trimStart().length;
    const key = match[1].trim();

    if (indent === 0) {
      if (key.startsWith("_")) continue;
      currentCategory = { slug: key, groups: [] };
      categories.push(currentCategory);
      currentL1 = null;
      inCategoryKeywords = false;
      inL1Keywords = false;
      continue;
    }

    if (indent === 2) {
      inCategoryKeywords = key === "keywords";
      if (!inCategoryKeywords) {
        currentL1 = null;
        inL1Keywords = false;
      }
      continue;
    }

    if (indent === 4) {
      if (!inCategoryKeywords || currentCategory == null) {
        continue;
      }

      currentL1 = { slug: key, keywords: [] };
      currentCategory.groups.push(currentL1);
      inL1Keywords = false;
      continue;
    }

    if (indent === 6) {
      inL1Keywords = key === "keywords";
      continue;
    }

    if (indent === 8 && inL1Keywords && currentL1 != null) {
      currentL1.keywords.push(key);
    }
  }

  return categories;
}

function buildUrlEntry(path, changefreq, priority, lastmod) {
  const loc = `${SITE_URL}${path}`;
  return [
    "  <url>",
    `    <loc>${escapeHtml(loc)}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    `    <changefreq>${changefreq}</changefreq>`,
    `    <priority>${priority.toFixed(1)}</priority>`,
    "  </url>",
  ].join("\n");
}

const WEB_SRC = "src/Quizymode.Web/src";

const staticPaths = [
  { path: "/", changefreq: "weekly", priority: 1.0, srcPaths: [`${WEB_SRC}/features/home`] },
  { path: "/categories", changefreq: "weekly", priority: 0.9, srcPaths: [`${WEB_SRC}/features/categories`] },
  { path: "/collections", changefreq: "weekly", priority: 0.8, srcPaths: [`${WEB_SRC}/features/collections`] },
  { path: "/about", changefreq: "monthly", priority: 0.7, srcPaths: [`${WEB_SRC}/features/about`] },
  { path: "/roadmap", changefreq: "monthly", priority: 0.6, srcPaths: [`${WEB_SRC}/features/roadmap`] },
  { path: "/feedback", changefreq: "monthly", priority: 0.6, srcPaths: [`${WEB_SRC}/features/feedback`] },
  { path: "/privacy", changefreq: "yearly", priority: 0.3, srcPaths: [`${WEB_SRC}/features/legal`] },
  { path: "/terms", changefreq: "yearly", priority: 0.3, srcPaths: [`${WEB_SRC}/features/legal`] },
];

/** Ids of the seed items a collection holds: its itemIds plus the public items under its keywordPaths. */
function collectionItemIds(collection, publicItems) {
  const ids = new Set(collection.itemIds ?? []);
  for (const path of collection.keywordPaths ?? []) {
    for (const item of publicItems) {
      if (
        item.category === path.category &&
        item.navigationKeyword1 === path.keyword1 &&
        (!path.keyword2 || item.navigationKeyword2 === path.keyword2)
      ) {
        ids.add(item.itemId);
      }
    }
  }
  return ids;
}

/**
 * The sitemap XML. `seedItems` and `collections` are the shapes loadSeedItems and loadPublicCollections return and
 * `lastMod(repoPaths)` gives a date; `today` is used when it gives none.
 */
export function buildSitemap({ taxonomyText, seedItems, collections, promoted, lastMod, today = currentDay() }) {
  const dateOf = (paths) => lastMod(paths) || today;
  const taxonomyLastMod = dateOf([TAXONOMY_REPO_PATH]);
  const entries = staticPaths.map((entry) => ({ ...entry, lastmod: dateOf(entry.srcPaths) }));
  const add = (path, changefreq, priority, lastmod) => entries.push({ path, changefreq, priority, lastmod });

  const publicEntries = seedItems.filter(({ item }) => isPublic(item));
  const topics = new Map();
  for (const { item, file } of publicEntries) {
    const scope = topicScope(item);
    const topic = topics.get(scope) ?? { count: 0, files: new Set() };
    topic.count += 1;
    topic.files.add(file);
    topics.set(scope, topic);
  }
  const groupsWithItems = new Set(publicEntries.map(({ item }) => `${item.category}/${item.navigationKeyword1}`));
  const topicLastMod = (scope) => dateOf([...(topics.get(scope)?.files ?? [])]);

  for (const category of parseTaxonomy(taxonomyText)) {
    const categoryPath = `/categories/${encodeURIComponent(category.slug)}`;
    add(categoryPath, "weekly", 0.8, taxonomyLastMod);

    for (const group of category.groups) {
      // An empty topic page is a soft 404 (AC 5.2.73).
      if (!groupsWithItems.has(`${category.slug}/${group.slug}`)) continue;
      const groupPath = `${categoryPath}/${encodeURIComponent(group.slug)}`;
      add(groupPath, "weekly", 0.7, taxonomyLastMod);

      for (const keyword of group.keywords) {
        const scope = `${category.slug}/${group.slug}/${keyword}`;
        if ((topics.get(scope)?.count ?? 0) >= MIN_TOPIC_ITEMS) {
          add(`${groupPath}/${encodeURIComponent(keyword)}`, "weekly", 0.6, topicLastMod(scope));
        }
      }
    }
  }

  for (const { scope } of promoted) {
    add(`/categories/${scope}`, "weekly", 0.7, topicLastMod(scope));
  }

  const publicItems = publicEntries.map(({ item }) => item);
  for (const { collection, file } of collections) {
    if (collectionItemIds(collection, publicItems).size >= MIN_COLLECTION_ITEMS) {
      const path = `/collections/${collection.collectionId}/${collectionNameToSlug(collection.name)}`;
      add(path, "weekly", 0.6, dateOf([file]));
    }
  }

  // A later entry for the same path wins (a promoted scope is usually also a topic page).
  const uniquePaths = new Map(entries.map((entry) => [entry.path, entry]));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...Array.from(uniquePaths.values(), (entry) =>
      buildUrlEntry(entry.path, entry.changefreq, entry.priority, entry.lastmod),
    ),
    "</urlset>",
    "",
  ].join("\n");
}

function main() {
  const xml = buildSitemap({
    taxonomyText: readFileSync(resolve(REPO_ROOT, TAXONOMY_REPO_PATH), "utf8"),
    seedItems: loadSeedItems(REPO_ROOT),
    collections: loadPublicCollections(REPO_ROOT),
    promoted: loadPromotedScopes(WEB_ROOT),
    lastMod: createGitLastMod(REPO_ROOT),
  });
  writeFileSync(SITEMAP_PATH, xml, "utf8");
  console.log(`Generated ${xml.match(/<url>/g).length} sitemap URLs at ${SITEMAP_PATH}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
