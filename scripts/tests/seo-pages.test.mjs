// Tests for #723: the static pages of the promoted scopes. Dates are injected; only node: built-ins and repo files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIRRORED_CLASSES, main, renderScopePage } from "../../src/Quizymode.Web/scripts/generate-seo-pages.mjs";
import { loadPromotedScopes, loadSeedItems, topicScope } from "../../src/Quizymode.Web/scripts/seo-data.mjs";
import { blockedInlineScripts } from "../infra/check-live-csp.mjs";
import { buildCsp, parseEnv } from "../infra/web-security-headers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const web = path.join(root, "src", "Quizymode.Web");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const sourceHtml = read("src", "Quizymode.Web", "index.html");
const csp = buildCsp({ html: sourceHtml, env: parseEnv(read("src", "Quizymode.Web", ".env.production")) });
const scopes = loadPromotedScopes(web);
const seed = loadSeedItems(root);
const itemsOf = (scope) => seed.filter(({ item }) => topicScope(item) === scope).map(({ item }) => item);

// The shape vite build gives dist/index.html: the module script moves into <head> and #root keeps its attributes.
const distHtml = sourceHtml
  .replace(/\s*<script type="module" src="\/src\/main\.tsx"><\/script>/, "")
  .replace("</head>", '  <script type="module" crossorigin src="/assets/index-abc.js"></script>\n  </head>')
  .replace("%QUIZYMODE_BUILD_VERSION%", "1.2.3");

const render = (templateHtml, scope, items = itemsOf(scope.scope)) =>
  renderScopePage({ templateHtml, scope, items, lastmod: "2026-03-04" });

const tags = (html, pattern) => html.match(pattern) ?? [];
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const blockOf = (html) => html.slice(html.indexOf("<div data-static-landing"), html.lastIndexOf("</body>"));

for (const [shape, templateHtml] of [["source", sourceHtml], ["vite-built", distHtml]]) {
  test(`#723 AC1: each promoted page has its own head, heading and facts (${shape} template)`, () => {
    const titles = new Set();
    const descriptions = new Set();
    for (const scope of scopes) {
      const html = render(templateHtml, scope);
      const url = `https://www.quizymode.com/categories/${scope.scope}`;
      const code = scope.scope.split("/")[2].toUpperCase();

      const title = tags(html, /<title\b[^>]*>[^<]*<\/title>/g);
      const appTitle = /<title>([^<]*)<\/title>/.exec(templateHtml)[1];
      assert.deepEqual(title, [`<title data-rh="true" data-default="${appTitle}">${scope.title}</title>`]);
      assert.ok(scope.title.includes(code));
      titles.add(scope.title);
      descriptions.add(scope.description);

      for (const [name, value] of [
        ['name="title"', scope.title],
        ['name="description"', scope.description],
        ['property="og:url"', url],
        ['property="og:title"', scope.title],
        ['property="og:description"', scope.description],
        ['name="twitter:url"', url],
        ['name="twitter:title"', scope.title],
        ['name="twitter:description"', scope.description],
      ]) {
        const found = tags(html, /<meta\b[^>]*>/g).filter((tag) => tag.includes(` ${name}`));
        assert.equal(found.length, 1, name);
        assert.equal(attribute(found[0], "content"), value, name);
        assert.equal(attribute(found[0], "data-rh"), "true", name);
        const original = tags(templateHtml, /<meta\b[^>]*>/g).find((tag) => tag.includes(` ${name}`));
        assert.equal(attribute(found[0], "data-default"), attribute(original, "content"), name);
      }

      assert.deepEqual(tags(html, /<link\b[^>]*rel="canonical"[^>]*>/g), [
        `<link rel="canonical" data-rh="true" href="${url}" />`,
      ]);
      assert.equal(tags(html, /data-rh="true"/g).length, 10);

      const block = blockOf(html);
      assert.equal(tags(html, /<h1\b/g).length, 1);
      assert.ok(block.includes(`>${scope.h1}</h1>`));
      assert.ok(block.includes(`>${scope.description}</p>`));
      assert.ok(block.includes(">Unofficial practice questions. Not affiliated with the exam provider.</p>"));
      const count = itemsOf(scope.scope).filter((item) => item.isPrivate !== true).length;
      assert.ok(count >= 10);
      assert.ok(block.includes(`>${count} questions</p>`));
      assert.ok(block.includes('Last updated <time datetime="2026-03-04">March 4, 2026</time>'));

      assert.deepEqual(tags(html, /data-static-ld="[^"]*"/g), [`data-static-ld="/categories/${scope.scope}"`]);
      const jsonLd = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
        .map((match) => JSON.parse(match[1]))
        .filter((data) => data["@type"] === "BreadcrumbList");
      assert.equal(jsonLd.length, 1);
      const crumbs = jsonLd[0].itemListElement;
      assert.deepEqual(crumbs.map((c) => c.name).slice(0, 3), ["Home", "Categories", "Exams"]);
      assert.equal(crumbs.at(-1).name, code);
      assert.equal(crumbs.at(-1).item, url);
      assert.deepEqual(crumbs.map((c) => c.position), [1, 2, 3, 4, 5]);

      // The block sits inside #root, so React replaces it.
      assert.match(html, /<div id="root"[^>]*><div data-static-landing/);
      assert.deepEqual(blockedInlineScripts(html, csp), []);
      const scripts = (page) => tags(page, /<script(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/script>/gi);
      assert.deepEqual(scripts(html), scripts(templateHtml));
    }
    assert.equal(titles.size, scopes.length);
    assert.equal(descriptions.size, scopes.length);
  });
}

test("#723 AC1: the generator fails when the template drifted from the expected shape", () => {
  for (const broken of [
    sourceHtml.replace(/<title>[^<]*<\/title>/, ""),
    sourceHtml.replace('property="og:url"', 'property="og:address"'),
    sourceHtml.replace("</title>", "</title><title>Second</title>"),
    sourceHtml.replace('id="root"', 'id="app"'),
    sourceHtml.replace("</head>", '<link rel="canonical" href="/" /></head>'),
  ]) {
    assert.throws(() => render(broken, scopes[0]), /index\.html must/);
  }
});

test("#723 AC1: main writes only into dist/, dated from the scope's seed files", () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "qm-seo-"));
  const publicDir = path.join(web, "public");
  const snapshot = () =>
    fs
      .readdirSync(publicDir, { recursive: true })
      .map((name) => `${name}:${fs.statSync(path.join(publicDir, String(name))).mtimeMs}`)
      .sort();
  try {
    assert.throws(() => main({ distDir: dist, repoRoot: root, lastMod: () => "2026-03-04" }), /run vite build first/);
    fs.writeFileSync(path.join(dist, "index.html"), distHtml);
    const before = snapshot();
    const asked = [];
    main({
      distDir: dist,
      repoRoot: root,
      lastMod: (files) => {
        asked.push(files);
        return "2026-03-04";
      },
    });

    assert.deepEqual(snapshot(), before);
    assert.deepEqual(asked, [
      [
        "data/seed-source/items/exams/exams.aws.aif-c01.001.json",
        "data/seed-source/items/exams/exams.aws.aif-c01.002.json",
      ],
      [
        "data/seed-source/items/exams/exams.anthropic.ccar-f.001.json",
        "data/seed-source/items/exams/exams.anthropic.ccar-f.002.json",
      ],
    ]);
    const written = fs
      .readdirSync(dist, { recursive: true })
      .map((name) => String(name).replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".html"))
      .sort();
    assert.deepEqual(written, [
      "categories/exams/anthropic/ccar-f/index.html",
      "categories/exams/aws/aif-c01/index.html",
      "index.html",
    ]);
    assert.equal(fs.readFileSync(path.join(dist, "index.html"), "utf8"), distHtml);
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

const sample = (number, extra = {}) => ({
  question: `Question text ${number}`,
  correctAnswer: `Right ${number}`,
  incorrectAnswers: [`Wrong ${number}a`, `Wrong ${number}b`],
  explanation: `Because ${number}`,
  source: `https://www.example.com/${number}`,
  ...extra,
});

test("#723 AC2: the first 10 public items in file order, options, marked answer, escaping and safe sources", () => {
  const markup = '<img src=x onerror=alert(1)> "quoted" & \'single\' $& </script>';
  const items = [
    sample(1, { question: markup, correctAnswer: markup, incorrectAnswers: [markup], explanation: markup }),
    sample(2, { source: "javascript:alert(1)" }),
    sample(3, { isPrivate: true }),
    sample(4, { source: 'HTTP://example.com/a?b=1&c="><b>' }),
    sample(5, { source: "", explanation: "" }),
    sample(6, { source: "ftp://example.com/file" }),
    ...Array.from({ length: 7 }, (_, i) => sample(i + 7)),
  ];
  const block = blockOf(render(distHtml, scopes[0], items));
  const articles = block.match(/<article>[\s\S]*?<\/article>/g);
  assert.equal(articles.length, 10);
  assert.ok(block.includes(">12 questions</p>"));
  assert.ok(!block.includes("Question text 3<"), "private item");
  // Items 2, 4 to 12 follow the first one in file order; 13 is past the first 10 public items.
  assert.deepEqual(
    articles.slice(1).map((article) => Number(/Question text (\d+)</.exec(article)[1])),
    [2, 4, 5, 6, 7, 8, 9, 10, 11],
  );
  articles.forEach((article, i) => assert.ok(article.includes(`>Question ${i + 1}</h3>`)));

  const options = [...articles[1].matchAll(/<li\b[^>]*>([^<]*)<\/li>/g)].map((match) => match[1]);
  assert.deepEqual(options, ["Right 2 (correct answer)", "Wrong 2a", "Wrong 2b"]);
  assert.ok(articles[1].includes(">Explanation: Because 2</p>"));

  const escaped =
    "&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot; &amp; &#39;single&#39; $&amp; &lt;/script&gt;";
  assert.equal(articles[0].split(escaped).length - 1, 4, "question, both options and explanation");
  assert.ok(!block.includes("<img"));
  assert.ok(!block.includes("<b>"));
  for (const tag of block.match(/<[^>]*>/g)) assert.doesNotMatch(tag, /\son\w+\s*=|\sstyle=/, tag);

  assert.ok(articles[0].includes('href="https://www.example.com/1" rel="nofollow noopener"'));
  assert.ok(articles[0].includes('Source: example.com<span class="sr-only"> for question 1</span>'));
  assert.ok(!articles[1].includes("<a "));
  assert.ok(articles[1].includes(">Source: javascript:alert(1)</p>"));
  assert.ok(articles[2].includes('href="HTTP://example.com/a?b=1&amp;c=&quot;&gt;&lt;b&gt;"'));
  assert.ok(!articles[3].includes("Source:") && !articles[3].includes("Explanation:"));
  assert.ok(!articles[4].includes("<a "), "only http and https sources are linked");
  assert.ok(articles[4].includes(">Source: ftp://example.com/file</p>"));
  const links = block.match(/<a href="[^"]*"/g).filter((link) => !link.includes('href="/"'));
  assert.ok(links.every((link) => /href="https?:\/\//i.test(link)));
});

test("#723 AC2: every question of a promoted page has a source link", () => {
  for (const scope of scopes) {
    const articles = blockOf(render(distHtml, scope)).match(/<article>[\s\S]*?<\/article>/g);
    assert.equal(articles.length, 10);
    for (const article of articles) assert.match(article, /<a href="https?:\/\//);
  }
});

test("#723 AC2: a promoted scope with no public item fails the build", () => {
  assert.throws(() => render(distHtml, scopes[0], []), /no public seed items/);
  assert.throws(() => render(distHtml, scopes[0], [sample(1, { isPrivate: true })]), /no public seed items/);
});

test("#723 AC5: the mirrored layout classes still exist in the app sources", () => {
  const app = [
    ["components", "Layout.tsx"],
    ["components", "ScopeLandingHeader.tsx"],
    ["features", "categories", "pages", "CategoriesPage.tsx"],
  ]
    .map((parts) => fs.readFileSync(path.join(web, "src", ...parts), "utf8"))
    .join("\n");
  const known = new Set(app.split(/[\s"'`{}]+/));
  for (const classes of Object.values(MIRRORED_CLASSES)) {
    assert.deepEqual(classes.split(" ").filter((name) => !known.has(name)), []);
  }
});
