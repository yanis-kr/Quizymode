// Exercise the viewer-request Function locally without AWS calls.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPromotedScopes } from "../../src/Quizymode.Web/scripts/seo-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const code = fs.readFileSync(path.join(root, "scripts", "infra", "cloudfront", "spa-rewrite.js"), "utf8");
const handle = new Function("event", `${code}; return handler(event);`);
const run = (uri) => handle({ request: { uri } }).uri;
const scopes = loadPromotedScopes(path.join(root, "src", "Quizymode.Web")).map((entry) => entry.scope);

test("#723 AC4: each promoted path, with and without a trailing slash, maps to its own index.html", () => {
  assert.deepEqual(scopes, ["exams/aws/aif-c01", "exams/anthropic/ccar-f"]);
  for (const scope of scopes) {
    const page = `/categories/${scope}/index.html`;
    assert.equal(run(`/categories/${scope}`), page);
    assert.equal(run(`/categories/${scope}/`), page);
    assert.equal(run(page), page);
  }
});

test("#723 AC4: every other extensionless path maps to /index.html and file paths are unchanged", () => {
  for (const uri of [
    "/",
    "/categories",
    "/categories/",
    "/categories/exams/aws",
    "/categories/exams/aws/saa-c03",
    "/categories/exams/aws/saa-c03/",
    "/categories/exams/aws/aif-c01/extra",
    "/categories/exams/aws/aif-c01//",
    "/exams/aws/aif-c01",
    "/create/notes",
    "constructor",
  ]) {
    assert.equal(run(uri), "/index.html", uri);
  }
  for (const uri of ["/assets/app-abc123.js", "/sitemap.xml", "/categories/exams/aws/saa-c03/index.html"]) {
    assert.equal(run(uri), uri);
  }
});

test("#723 AC4: the Function's promoted list equals the data file", () => {
  const promoted = new Function(`${code}; return PROMOTED;`)();
  assert.deepEqual(Object.keys(promoted).sort(), scopes.map((scope) => `/categories/${scope}`).sort());
});

const legacyCategories = [
  ["/categories/french", "/categories/languages/french"],
  ["/categories/spanish", "/categories/languages/spanish"],
  ["/categories/us-history", "/categories/history/us-history"],
];

test("#976 A1: retired category URLs redirect permanently to their canonical paths", () => {
  for (const [legacy, canonical] of legacyCategories) {
    for (const uri of [legacy, `${legacy}/`]) {
      for (const querystring of [{}, { ref: { value: "legacy" } }]) {
        const response = handle({ request: { uri, querystring } });
        assert.equal(response.statusCode, 301, uri);
        assert.equal(response.headers.location.value, `https://www.quizymode.com${canonical}`, uri);
      }
    }
  }
});

test("#976 A1: redirects preserve routing for other category paths, promoted pages and assets", () => {
  for (const [legacy, canonical] of legacyCategories) {
    for (const uri of [`${legacy}/child`, `${legacy}-extra`, `${legacy}//`, canonical, `${canonical}/`]) {
      assert.equal(run(uri), "/index.html", uri);
    }
  }

  assert.equal(run("/categories/exams/aws/aif-c01"), "/categories/exams/aws/aif-c01/index.html");
  assert.equal(run("/assets/app-abc123.js"), "/assets/app-abc123.js");
});
