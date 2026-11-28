// Tests for #723: the CloudFront SPA rewrite Function serves the promoted scopes from their static pages. No AWS calls.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPromotedScopes } from "../../src/Quizymode.Web/scripts/seo-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const code = fs.readFileSync(path.join(root, "scripts", "infra", "cloudfront", "spa-rewrite.js"), "utf8");
const run = (uri) => new Function("event", `${code}; return handler(event);`)({ request: { uri } }).uri;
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
