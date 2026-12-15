import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { evaluateCapture } from "../evaluate-user-guide-capture.js";
import { buildGuide, projectRoot, resolveGuideConfig, slugToFilename } from "../generate-user-guide.js";
import { readCaptureReport, writeViewportRecords } from "../user-guide-capture-report.js";
import {
  buildGuidePlan, guideSelection, PLANNED_GUIDE_SLUGS, readGuidePlan, unavailableGuideShot, writeGuidePlan,
} from "../user-guide-plan.js";
import { shotDir, THEMES } from "../user-guide-themes.js";

const [subject, topic, subtopic, list, flashcards, quiz] = PLANNED_GUIDE_SLUGS;

function taxonomy(...scopes) {
  const categories = new Map();
  for (const [slug, topicSlug, leaf, itemCount] of scopes) {
    if (!categories.has(slug)) categories.set(slug, { slug, name: slug, groups: [] });
    const category = categories.get(slug);
    let group = category.groups.find((existing) => existing.slug === topicSlug);
    if (!group) {
      group = { slug: topicSlug, keywords: [] };
      category.groups.push(group);
    }
    group.keywords.push({ slug: leaf, itemCount });
  }
  return { categories: [...categories.values()] };
}

function question(id, props = {}) {
  return {
    id,
    question: `Question ${id}?`,
    correctAnswer: "Correct",
    incorrectAnswers: ["Incorrect"],
    isPrivate: false,
    ...props,
  };
}

const examples = taxonomy(
  ["art", "color", "green", 50],
  ["music", "rhythm", "tempo", 9],
  ["science", "physics", "forces", 30],
  ["science", "astronomy", "stars", 30],
  ["science", "astronomy", "planets", 20],
  ["history", "places", "rome", 20],
);
const getItems = async (leaf) => [question(leaf.subtopic)];

test("#949 plans coherent routes and ranks subjects before count and ordinal leaf path", async () => {
  const plan = await buildGuidePlan({ taxonomy: examples, popularity: ["retired", "science", "music"], getItems });
  assert.equal(plan.steps[subject].route, "/categories/science");
  assert.equal(plan.steps[topic].route, "/categories/science/astronomy");
  assert.equal(plan.steps[subject].expectedChild, "astronomy");
  assert.equal(plan.steps[topic].expectedChild, "stars");
  assert.equal(plan.steps[subtopic].leafPath, "/categories/science/astronomy/stars");
  assert.deepEqual(plan.steps[subtopic].questionIds, ["stars"]);
  assert.match(plan.steps[subtopic].rankingReason, /Ranked subject \(1/);
  assert.equal(plan.steps[list].leafPath, "/categories/music/rhythm/tempo");
  assert.equal(plan.steps[flashcards].leafPath, "/categories/art/color/green");
  assert.equal(plan.steps[quiz].leafPath, "/categories/history/places/rome");
  assert.match(plan.coverageOrder, /Topic and subtopic popularity are not measured/);

  const changedRanking = await buildGuidePlan({ taxonomy: examples, popularity: ["history", "art"], getItems });
  assert.equal(changedRanking.steps[subject].route, "/categories/history");
  const changedCatalog = await buildGuidePlan({
    taxonomy: taxonomy(["science", "new-branch", "new-leaf", 30]),
    popularity: ["science"], getItems,
  });
  assert.equal(changedCatalog.steps[topic].route, "/categories/science/new-branch");
});

test("#949 plans a quiz cold entry that preserves the chosen public question outside the random draw", async () => {
  const plan = await buildGuidePlan({ taxonomy: examples, popularity: ["science", "music"], getItems });
  assert.equal(plan.steps[quiz].route, "/quiz/history/item/rome");
  assert.equal(plan.steps[quiz].leafPath, "/categories/history/places/rome");
  assert.deepEqual(plan.steps[quiz].questionIds, ["rome"]);
  assert.equal(new URL(plan.steps[flashcards].route, "https://example.test").searchParams.get("nav"), "color,green");
});

test("#949 skips zero-count, broken, private, incomplete and reserved questions and reuses cached reads", async () => {
  const seen = new Map();
  const fixture = taxonomy(
    ["zero", "topic", "zero-leaf", 0],
    ["unavailable", "topic", "error", 100],
    ["private", "topic", "hidden", 99],
    ["science", "topic", "first", 10],
    ["science", "topic", "second", 9],
  );
  const inputs = {
    taxonomy: fixture,
    popularity: null,
    reservedQuestions: [question("fixed", { question: "  Fixed   Stem " })],
    getItems: async ({ subtopic }) => {
      seen.set(subtopic, (seen.get(subtopic) ?? 0) + 1);
      if (subtopic === "error") throw new Error("Missing");
      if (subtopic === "hidden") return [question("private-item", { isPrivate: true })];
      if (subtopic === "first") return [
        question("duplicate-fixed", { question: "fixed stem" }),
        question("missing-answer", { correctAnswer: " " }),
        question("navigation", { question: "Dynamic Stem" }),
        question("duplicate-dynamic", { question: "dynamic  stem" }),
        question("for-flashcards"),
        question("bad-quiz", { incorrectAnswers: ["Correct", " "] }),
        question("for-quiz"),
      ];
      return [question("for-list", { incorrectAnswers: [] })];
    },
  };
  const plan = await buildGuidePlan(inputs);
  assert.equal(plan.popularityFallback, "Popularity unavailable; using catalog coverage");
  assert.deepEqual(plan.steps[subtopic].questionIds, ["navigation"]);
  assert.equal(new URL(plan.steps[subtopic].route, "https://fixture.test").searchParams.get("page"), "3");
  assert.deepEqual(plan.steps[list].questionIds, ["for-list"]);
  assert.match(plan.steps[list].diversityReason, /different leaf/);
  assert.deepEqual(plan.steps[flashcards].questionIds, ["for-flashcards"]);
  assert.match(plan.steps[flashcards].diversityReason, /reusing the leaf/);
  assert.deepEqual(plan.steps[quiz].questionIds, ["for-quiz"]);
  assert.deepEqual([...seen], [["error", 1], ["hidden", 1], ["first", 1], ["second", 1]]);
  assert.deepEqual(await buildGuidePlan(inputs), plan);
});

test("#949 falls back to ordinal path for equal unranked counts when rankings are stale or empty", async () => {
  const fixture = taxonomy(["zulu", "topic", "z", 10], ["alpha", "topic", "a", 10]);
  for (const popularity of [["stale"], []]) {
    const plan = await buildGuidePlan({ taxonomy: fixture, popularity, getItems });
    assert.equal(plan.steps[subject].route, "/categories/alpha");
    assert.equal(plan.steps[list].leafPath, "/categories/zulu/topic/z");
    assert.match(plan.steps[subject].rankingReason, /no eligible subjects.*catalog coverage/);
  }
});

test("#949 reserves candidate checks for other subjects when the highest-ranked subject has many stale leaves", async () => {
  const viable = ["alpha", "bravo", "charlie", "delta"];
  const fixture = taxonomy(
    ...Array.from({ length: 48 }, (_, index) => ["stale-first", "topic", `stale-${index}`, 20]),
    ...viable.flatMap((name) => [[name, "topic", "missing", 10], [name, "topic", "usable", 5]]),
  );
  const seen = [];
  const plan = await buildGuidePlan({
    taxonomy: fixture,
    popularity: ["stale-first", ...viable],
    getItems: async (leaf) => {
      seen.push(leaf.path);
      return leaf.subtopic === "usable" ? [question(leaf.subject)] : [];
    },
  });
  for (const [index, slug] of [subtopic, list, flashcards, quiz].entries()) {
    assert.equal(plan.steps[slug].leafPath, `/categories/${viable[index]}/topic/usable`);
  }
  assert.equal(seen.length, 48);
  assert.equal(new Set(seen).size, seen.length);
});

test("#949 empty catalog reports failed themes and hits the existing key-page gate", async () => {
  const plan = await buildGuidePlan({ taxonomy: taxonomy(), popularity: ["stale"], getItems });
  for (const slug of PLANNED_GUIDE_SLUGS) assert.equal(plan.steps[slug].status, "unavailable");
  const record = unavailableGuideShot(quiz, plan.steps[quiz]);
  assert.match(record.error, /No usable distinct public question/);
  assert.equal(record.attempts, 0);
  assert.equal(evaluateCapture({ viewports: { desktop: [record] } }, ["desktop"]).blocked, true);
  assert.ok(evaluateCapture({ viewports: { desktop: [record] } }, ["desktop"]).keyFailures.includes("desktop/light/mode-quiz (failed)"));
});

test("#949 viewport workers read one saved plan and the report records matching metadata with theme outcomes", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guide-plan-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plan = await buildGuidePlan({ taxonomy: examples, popularity: ["science"], getItems });
  writeGuidePlan(root, plan);
  for (const viewport of ["desktop", "mobile"]) {
    const shared = readGuidePlan(root);
    const selection = guideSelection(shared, quiz);
    const basis = { coverageOrder: shared.coverageOrder, popularityFallback: shared.popularityFallback };
    const light = viewport === "mobile" ? { status: "failed", error: "Fixture error" } : { status: "captured" };
    writeViewportRecords(root, viewport, [{
      slug: quiz, status: light.status, attempts: 1, selection, themes: { dark: { status: "captured" }, light },
    }], basis);
  }
  const { selectionBasis, viewports } = readCaptureReport(root);
  assert.equal(selectionBasis.coverageOrder, plan.coverageOrder);
  assert.deepEqual(viewports.desktop[0].selection, viewports.mobile[0].selection);
  assert.ok(viewports.desktop[0].selection.questionIds.length);
  assert.equal(viewports.desktop[0].selection.question, undefined);
  assert.equal(viewports.desktop[0].themes.light.status, "captured");
  assert.equal(viewports.mobile[0].themes.light.status, "failed");
});

test("#949 Markdown without a report and Pages with fixture captures use neutral labels and stable image URLs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guide-output-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const captures = path.join(root, "captures");
  const pages = path.join(root, "pages");
  const labels = ["Open a subject", "Open a topic", "Study a subtopic"];
  const filenames = ["04.nav-geography.png", "05.nav-geography-capitals.png", "06.nav-geography-capitals-world.png"];
  for (const viewport of ["desktop", "mobile"]) {
    const outputFile = path.join(root, `${viewport}.md`);
    buildGuide({ ...resolveGuideConfig(viewport), outputFile });
    const markdown = fs.readFileSync(outputFile, "utf8");
    assert.doesNotMatch(markdown, /here: (Geography|Capitals|World)|opening Geography/);
    for (const [index, heading] of labels.entries()) {
      assert.ok(markdown.includes(`### ${heading}`));
      assert.ok(markdown.includes(`![${heading}](https://yanis-kr.github.io/Quizymode/assets/dark/${viewport}/${filenames[index]}`));
      assert.equal(slugToFilename(PLANNED_GUIDE_SLUGS[index]), filenames[index]);
      for (const theme of THEMES) {
        const dir = shotDir(captures, theme, viewport);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, filenames[index]), "fixture shot");
      }
    }
  }
  execFileSync(process.execPath, ["scripts/build-user-guide-site.js", "--output-dir", pages], {
    cwd: projectRoot,
    env: { ...process.env, USER_GUIDE_SCREENSHOT_ROOT: captures },
  });
  const html = fs.readFileSync(path.join(pages, "index.html"), "utf8");
  assert.match(html, /id="faq"/);
  for (const [index, heading] of labels.entries()) {
    assert.ok(html.includes(heading));
    for (const viewport of ["desktop", "mobile"]) {
      for (const theme of THEMES) assert.ok(html.includes(`assets/${theme}/${viewport}/${filenames[index]}`));
    }
  }
});

test("AC 7.1.9 guide plan and capture use none of the eight retired Starter collection ids (#1120)", () => {
  const dir = path.join(projectRoot, "data", "seed-source", "collections", "public");
  const ids = fs.readdirSync(dir)
    .filter((name) => name.startsWith("starter-") && name.endsWith(".json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")).collectionId);
  assert.equal(ids.length, 8);
  const roots = [path.join(projectRoot, "playwright", "screenshots"), path.join(projectRoot, "scripts")];
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules") walk(full); }
      else if (/user-guide|screenshots/.test(full) && /\.(ts|js|mjs)$/.test(entry.name) && entry.name !== "user-guide-plan.test.mjs") files.push(full);
    }
  };
  roots.forEach(walk);
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const id of ids) assert.ok(!text.includes(id), `${path.basename(file)} still references ${id}`);
  }
});
