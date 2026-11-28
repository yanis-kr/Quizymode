// Runs after vite build and writes one static page per promoted scope into dist/ only (#723). The page is the built
// index.html with its own head tags and a copy of the landing layout inside #root, which React replaces on load.
// The class strings of the wrappers and header mirror Layout.tsx, CategoriesPage.tsx and ScopeLandingHeader.tsx so
// the heading does not move; change them together.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SITE_URL,
  createGitLastMod,
  escapeHtml,
  isPublic,
  loadPromotedScopes,
  loadSeedItems,
  topicScope,
} from "./seo-data.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const SAMPLE_SIZE = 10;
const UNOFFICIAL_LINE = "Unofficial practice questions. Not affiliated with the exam provider.";
const SEGMENT_NAMES = { exams: "Exams", aws: "AWS", anthropic: "Anthropic" };

/** Class strings copied from the app sources (the test checks that every class still exists there). */
export const MIRRORED_CLASSES = {
  shell:
    "flex min-h-screen flex-col bg-[radial-gradient(circle_at_top,var(--qm-shell-a)_0%,var(--qm-shell-b)_34%,var(--qm-shell-c)_100%)] print:bg-none print:bg-surface",
  nav: "relative z-40 border-b border-slate-200/70 bg-surface/95 shadow-sm backdrop-blur print:hidden",
  navWidth: "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8",
  navRow: "flex justify-between h-14",
  navLeft: "flex",
  home: "flex items-center px-2 py-2 text-xl font-bold text-indigo-ink hover:text-indigo-ink border-b-2 -mb-px border-transparent",
  main: "mx-auto flex-1 w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8",
  stage:
    "rounded-[32px] border border-white/45 bg-[linear-gradient(180deg,var(--qm-stage-a)_0%,var(--qm-stage-b)_100%)] p-2 text-gray-900 shadow-2xl shadow-slate-950/20 backdrop-blur sm:p-6 lg:p-8 print:rounded-none print:border-0 print:bg-none print:bg-surface print:p-0 print:shadow-none",
  page: "space-y-4 px-3 py-4 sm:px-0",
  card: "rounded-[30px] border border-on-panel/10 bg-surface/95 p-3 shadow-2xl shadow-slate-950/20 backdrop-blur sm:p-5",
  header: "pb-3",
  h1: "break-words text-2xl font-semibold text-gray-900 sm:text-3xl",
  description: "mt-1 text-sm text-gray-600",
  note: "mt-1 text-xs text-gray-500",
};

/** Replaces the single match of `pattern`; a template that drifted from the expected shape fails the build. */
function replaceOnce(html, pattern, replacement, what) {
  const matches = html.match(pattern) ?? [];
  if (matches.length !== 1) throw new Error(`index.html must contain ${what} exactly once, found ${matches.length}`);
  return html.replace(matches[0], () => replacement(matches[0]));
}

const META_TAG = /<meta\b(?:[^<>"]|"[^"]*")*>/g;

function replaceMeta(html, attribute, name, content) {
  const matches = (html.match(META_TAG) ?? []).filter((tag) => tag.includes(`${attribute}="${name}"`));
  if (matches.length !== 1) {
    throw new Error(`index.html must contain meta ${name} exactly once, found ${matches.length}`);
  }
  const original = /\scontent="([^"]*)"/.exec(matches[0]);
  if (!original) throw new Error(`index.html must give meta ${name} a content`);
  const tag = `<meta ${attribute}="${name}" content="${escapeHtml(content)}" data-rh="true" data-default="${original[1]}" />`;
  return html.replace(matches[0], () => tag);
}

/** The title keeps the index.html text in data-default, like the meta tags: the app restores it on other routes. */
function replaceTitle(html, title) {
  return replaceOnce(
    html,
    /<title>[\s\S]*?<\/title>/g,
    (match) => {
      const original = match.slice("<title>".length, -"</title>".length).replaceAll('"', "&quot;");
      return `<title data-rh="true" data-default="${original}">${escapeHtml(title)}</title>`;
    },
    "<title>",
  );
}

function breadcrumb(scope) {
  const segments = scope.split("/");
  const crumbs = [
    ["Home", "/"],
    ["Categories", "/categories"],
    ...segments.map((segment, index) => [
      index === segments.length - 1
        ? segment.toUpperCase()
        : (SEGMENT_NAMES[segment] ?? segment.charAt(0).toUpperCase() + segment.slice(1)),
      `/categories/${segments.slice(0, index + 1).join("/")}`,
    ]),
  ];
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, path], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: `${SITE_URL}${path}`,
    })),
  };
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  // data-static-ld names the page it describes; the app removes the block on leaving that page. Not data-rh, which
  // would drop it as soon as the app starts.
  return `<script type="application/ld+json" data-static-ld="/categories/${scope}">${json}</script>`;
}

function renderSource(source, number) {
  const text = String(source ?? "").trim();
  if (!text) return "";
  let host = null;
  if (/^https?:\/\//i.test(text)) {
    try {
      host = new URL(text).hostname.replace(/^www\./, "");
    } catch {
      // Not a usable address: shown as plain text.
    }
  }
  if (!host) return `<p class="mt-2 text-sm text-gray-600 [overflow-wrap:anywhere]">Source: ${escapeHtml(text)}</p>`;
  return (
    `<a href="${escapeHtml(text)}" rel="nofollow noopener" class="inline-flex min-h-[44px] items-center text-sm underline text-indigo-ink break-all focus-visible:ring-2 focus-visible:ring-indigo-500">` +
    `<span>Source: ${escapeHtml(host)}<span class="sr-only"> for question ${number}</span></span></a>`
  );
}

function renderQuestion(item, index) {
  const number = index + 1;
  const options = [item.correctAnswer, ...item.incorrectAnswers].map((option, position) =>
    position === 0
      ? `<li class="font-semibold text-emerald-700 [overflow-wrap:anywhere]">${escapeHtml(option)} (correct answer)</li>`
      : `<li class="[overflow-wrap:anywhere]">${escapeHtml(option)}</li>`,
  );
  return [
    `<li class="border-t border-gray-200 py-4"><article>`,
    `<h3 class="text-sm font-semibold text-gray-900">Question ${number}</h3>`,
    `<p class="mt-1 break-words text-base text-gray-900">${escapeHtml(item.question)}</p>`,
    `<ol class="mt-2 list-[upper-alpha] space-y-1 pl-6 text-sm text-gray-700">${options.join("")}</ol>`,
    item.explanation
      ? `<p class="mt-2 break-words whitespace-pre-line text-sm text-gray-600">Explanation: ${escapeHtml(item.explanation)}</p>`
      : "",
    renderSource(item.source, number),
    `</article></li>`,
  ].join("");
}

function renderStaticBlock({ scope, items, lastmod }) {
  const classes = MIRRORED_CLASSES;
  const longDate = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${lastmod}T00:00:00Z`));
  const count = `${items.length.toLocaleString("en-US")} ${items.length === 1 ? "question" : "questions"}`;
  return [
    `<div data-static-landing class="${classes.shell}">`,
    `<nav class="${classes.nav}"><div class="${classes.navWidth}"><div class="${classes.navRow}"><div class="${classes.navLeft}">`,
    `<a href="/" class="${classes.home}">Quizymode</a>`,
    `</div></div></div></nav>`,
    `<main class="${classes.main}"><div class="${classes.stage}"><div class="${classes.page}"><section class="${classes.card}">`,
    `<div class="${classes.header}">`,
    `<h1 class="${classes.h1}">${escapeHtml(scope.h1)}</h1>`,
    `<p class="${classes.description} break-words">${escapeHtml(scope.description)}</p>`,
    `<p class="${classes.note}">${UNOFFICIAL_LINE}</p>`,
    `<p class="${classes.note}">${count}</p>`,
    `<p class="${classes.note}">Last updated <time datetime="${lastmod}">${longDate}</time></p>`,
    `</div>`,
    `<section aria-labelledby="sample-questions" class="max-w-3xl min-w-0">`,
    `<h2 id="sample-questions" class="text-lg font-semibold text-gray-900">Sample questions</h2>`,
    `<ol role="list" class="list-none">${items.slice(0, SAMPLE_SIZE).map(renderQuestion).join("")}</ol>`,
    `</section></section></div></div></main></div>`,
  ].join("");
}

/**
 * The static page of one promoted scope. `scope` is its promoted-scopes.json entry, `items` its seed items in file
 * order (private ones are left out here) and `lastmod` a YYYY-MM-DD date. Throws when there is nothing to show.
 */
export function renderScopePage({ templateHtml, scope, items, lastmod }) {
  const publicItems = items.filter(isPublic);
  if (publicItems.length === 0) throw new Error(`promoted scope ${scope.scope} has no public seed items`);

  const url = `${SITE_URL}/categories/${scope.scope}`;
  let html = replaceTitle(templateHtml, scope.title);
  html = replaceMeta(html, "name", "title", scope.title);
  html = replaceMeta(html, "name", "description", scope.description);
  html = replaceMeta(html, "property", "og:url", url);
  html = replaceMeta(html, "property", "og:title", scope.title);
  html = replaceMeta(html, "property", "og:description", scope.description);
  html = replaceMeta(html, "name", "twitter:url", url);
  html = replaceMeta(html, "name", "twitter:title", scope.title);
  html = replaceMeta(html, "name", "twitter:description", scope.description);
  if (/<link\b[^>]*\brel="canonical"/.test(html)) throw new Error("index.html must not have its own canonical link");

  const added = `  <link rel="canonical" data-rh="true" href="${escapeHtml(url)}" />\n    ${breadcrumb(scope.scope)}\n  </head>`;
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  html = replaceOnce(html, /<\/head>/g, () => added.replaceAll("\n", eol), "</head>");
  const block = renderStaticBlock({ scope, items: publicItems, lastmod });
  return replaceOnce(html, /<div id="root"[^>]*>/g, (root) => root + block, '<div id="root">');
}

/** Writes dist/categories/<scope>/index.html for every promoted scope; nothing is written if any of them fails. */
export function main({
  distDir = join(REPO_ROOT, "src", "Quizymode.Web", "dist"),
  repoRoot = REPO_ROOT,
  lastMod = createGitLastMod(repoRoot, ["data/seed-source/items"]),
} = {}) {
  const templatePath = join(distDir, "index.html");
  if (!existsSync(templatePath)) throw new Error(`${templatePath} is missing: run vite build first`);
  const templateHtml = readFileSync(templatePath, "utf8");
  const seedItems = loadSeedItems(repoRoot);

  const pages = loadPromotedScopes(join(repoRoot, "src", "Quizymode.Web")).map((scope) => {
    const entries = seedItems.filter(({ item }) => topicScope(item) === scope.scope && isPublic(item));
    const items = entries.map(({ item }) => item);
    const lastmod = lastMod([...new Set(entries.map(({ file }) => file))]);
    return {
      file: join(distDir, "categories", ...scope.scope.split("/"), "index.html"),
      html: renderScopePage({ templateHtml, scope, items, lastmod }),
    };
  });

  for (const page of pages) {
    mkdirSync(dirname(page.file), { recursive: true });
    writeFileSync(page.file, page.html, "utf8");
  }
  console.log(`Generated ${pages.length} static scope pages in ${distDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
