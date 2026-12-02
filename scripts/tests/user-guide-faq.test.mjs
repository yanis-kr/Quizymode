import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  buildGuide, label, orderedSlugs, projectRoot, resolveGuideConfig, slugToFilename,
} from "../generate-user-guide.js";
import { faqEntries } from "../user-guide-faq.js";

const faqPath = "scripts/user-guide-faq.js";
const lastStep = orderedSlugs.at(-1);

function temporaryDirectory(t) {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const work = fs.mkdtempSync(path.join(tempRoot, "qm-guide-faq-"));
  t.after(() => {
    const target = fs.realpathSync(work);
    assert.equal(path.dirname(target), tempRoot);
    fs.rmSync(target, { recursive: true, force: true });
  });
  return work;
}

for (const viewport of ["desktop", "mobile"]) {
  test(`the ${viewport} Markdown guide includes the FAQ and TOC link without screenshot files (#974)`, (t) => {
    const work = temporaryDirectory(t);
    const outputFile = path.join(work, "guide.md");
    buildGuide({ ...resolveGuideConfig(viewport), outputFile, screenshotDir: path.join(work, "absent-screenshots") });
    const guide = fs.readFileSync(outputFile, "utf8");

    const toc = guide.match(/^## Table of Contents\n([\s\S]+?)^## /m)?.[1];
    assert.ok(toc);
    assert.match(toc, /^- \[FAQ\]\(#faq\)$/m);
    assert.equal([...toc.matchAll(/\]\(#faq\)/g)].length, 1);

    const faqHeading = "\n## FAQ\n\n";
    const [walkthrough, faq, extra] = guide.split(faqHeading);
    assert.match(walkthrough, new RegExp(`^### ${label(lastStep)}$`, "m"));
    assert.equal(extra, undefined);
    assert.equal(faq, faqEntries.map(({ question, answer }) => `### ${question}\n\n${answer}\n`).join("\n"));
  });
}

test("the Pages guide includes one text-only FAQ after the walkthrough when screenshot variants are missing (#974)", (t) => {
  const work = temporaryDirectory(t);
  const screenshotRoot = path.join(work, "shots");
  const outputDir = path.join(work, "site");
  const shotDir = path.join(screenshotRoot, "dark", "desktop");
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, slugToFilename(lastStep)), "");

  execFileSync(process.execPath, [path.join(projectRoot, "scripts/build-user-guide-site.js")], {
    env: {
      ...process.env,
      USER_GUIDE_SCREENSHOT_ROOT: screenshotRoot,
      USER_GUIDE_SITE_OUTPUT_DIR: outputDir,
    },
    stdio: "pipe",
  });
  const html = fs.readFileSync(path.join(outputDir, "index.html"), "utf8");
  const toc = html.match(/<nav class="toc"[\s\S]+?<\/nav>/)?.[0];
  assert.ok(toc);
  assert.equal([...toc.matchAll(/<a href="#faq">FAQ<\/a>/g)].length, 1);
  assert.equal([...html.matchAll(/id="faq"/g)].length, 1);
  const faq = html.match(/<section class="guide-section guide-faq"[\s\S]+?<\/section>/)?.[0];
  assert.ok(faq);
  assert.match(faq, /<h2 id="faq">FAQ<\/h2>/);
  const lastStepPosition = html.indexOf(`id="${lastStep}"`);
  assert.ok(lastStepPosition >= 0);
  assert.ok(html.indexOf(faq) > lastStepPosition);
  assert.doesNotMatch(faq, /<(?:img|figure)\b/);
  const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  const decode = value => value.replace(/&(?:amp|lt|gt|quot|#39);/g, match => entities[match]);
  const paragraphs = [...faq.matchAll(/<h3>([^<]*)<\/h3>\s*<p>([^<]*)<\/p>/g)];
  assert.deepEqual(paragraphs.map(([, question, answer]) => ({ question: decode(question), answer: decode(answer) })), faqEntries);
});

test("the scheduled Pages workflow pathspec detects a FAQ copy-only edit (#974)", (t) => {
  const workflow = fs.readFileSync(path.join(projectRoot, ".github/workflows/user-guide-pages.yml"), "utf8");
  const entries = workflow.match(/GUIDE_PATHS=\(\r?\n([\s\S]+?)^\s*\)/m)?.[1];
  assert.ok(entries);
  const pathspec = [...entries.matchAll(/^\s*'([^']+)'\s*$/gm)].map(([, entry]) => entry);
  const work = temporaryDirectory(t);
  const git = args => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(["init", "--quiet", "--template="]);
  const copyFile = path.join(work, faqPath);
  fs.mkdirSync(path.dirname(copyFile), { recursive: true });
  fs.writeFileSync(copyFile, "Original FAQ copy\n");
  git(["add", "--", faqPath]);
  fs.writeFileSync(copyFile, "Edited FAQ copy\n");

  assert.equal(git(["diff", "--name-only", "--", ...pathspec]).trim(), faqPath);
});
