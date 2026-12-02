import fs from "node:fs";
import path from "node:path";

const NAV_STEPS = ["nav-geography", "nav-geography-capitals", "nav-geography-capitals-world"];
export const PLANNED_GUIDE_SLUGS = [...NAV_STEPS, "items-add-to-collection", "mode-flashcards", "mode-quiz"];
export const FIXED_KEYWORD_FILTER_SCOPE = {
  category: "Geography",
  nav: ["capitals", "world"],
  keywords: ["western-europe", "oceania", "belgium", "switzerland", "australia"],
  pageSize: 10,
};

const MAX_CHECKED_LEAVES = 48;
export const CANDIDATE_PAGE_SIZE = 16;
const COVERAGE_ORDER = "Public item count, then ordinal full path. Topic and subtopic popularity are not measured.";

export function questionStem(question) {
  return question?.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() ?? "";
}

function leavesOf(taxonomy) {
  return (taxonomy?.categories ?? []).flatMap((category) =>
    category.groups.flatMap((topic) =>
      topic.keywords
        .filter((leaf) => leaf.itemCount > 0)
        .map((leaf) => {
          const parts = [category.slug, topic.slug, leaf.slug];
          return {
            category: category.name,
            subject: category.slug,
            topic: topic.slug,
            subtopic: leaf.slug,
            path: `/categories/${parts.map(encodeURIComponent).join("/")}`,
            publicItemCount: leaf.itemCount,
          };
        }),
    ),
  );
}

function isUsable(item, quiz) {
  if (item.isPrivate !== false || !item.id || !questionStem(item.question) ||
      !questionStem(item.correctAnswer)) {
    return false;
  }
  if (!quiz) return true;
  const answer = questionStem(item.correctAnswer);
  return (item.incorrectAnswers ?? []).some((option) => questionStem(option) && questionStem(option) !== answer);
}

function diversity(leaf, usedSubjects, usedLeaves) {
  if (!usedSubjects.has(leaf.subject)) return 0;
  return usedLeaves.has(leaf.path) ? 2 : 1;
}

const diversityReasons = [
  "Unused subject",
  "No usable unused subject; using a different leaf in a used subject",
  "No usable unused subject or unused leaf; reusing the leaf with a distinct question",
];

function compareOrdinal(left, right) {
  return left < right ? -1 : Number(left > right);
}

function listRoute(path, position, signedIn) {
  const query = new URLSearchParams({ view: "items", page: position, pagesize: "1", showAnswers: "true" });
  if (signedIn) query.set("filterType", "public");
  return `${path}?${query}`;
}

function studyRoute(mode, leaf, itemId) {
  const route = `/${mode}/${encodeURIComponent(leaf.subject)}/item/${encodeURIComponent(itemId)}`;
  // The quiz cold-entry contract seeds a linked item for the category scope only (AC 3.6.17).
  // A nav filter can replace it with a random question. Keep the leaf in the plan's metadata.
  if (mode === "quiz") return route;
  const query = new URLSearchParams({ nav: `${leaf.topic},${leaf.subtopic}` });
  return `${route}?${query}`;
}

/** Reserve checks across subjects in ranked order before probing any leaves. */
function leafCheckBudgets(leaves) {
  const counts = new Map();
  for (const leaf of leaves) counts.set(leaf.subject, (counts.get(leaf.subject) ?? 0) + 1);
  const remainingChecks = new Map();
  let budget = Math.min(MAX_CHECKED_LEAVES, leaves.length);
  while (budget > 0) {
    for (const [subject, count] of counts) {
      const allotted = remainingChecks.get(subject) ?? 0;
      if (allotted === count) continue;
      remainingChecks.set(subject, allotted + 1);
      budget -= 1;
      if (budget === 0) break;
    }
  }
  return remainingChecks;
}

/** Resolve steps in display allocation order against public, deterministically paged catalog results. */
export async function buildGuidePlan({ taxonomy, popularity, reservedQuestions = [], taxonomyError, getItems }) {
  const leaves = leavesOf(taxonomy);
  const subjects = new Set(leaves.map((leaf) => leaf.subject));
  const rankings = new Map();
  for (const subject of popularity ?? []) {
    if (subjects.has(subject) && !rankings.has(subject)) rankings.set(subject, rankings.size + 1);
  }
  const fallback = popularity == null
    ? "Popularity unavailable; using catalog coverage"
    : rankings.size === 0
      ? "Popularity returned no eligible subjects; using catalog coverage"
      : null;
  const rank = (leaf) => rankings.get(leaf.subject) ?? Number.MAX_SAFE_INTEGER;
  leaves.sort((a, b) => rank(a) - rank(b) ||
    b.publicItemCount - a.publicItemCount || compareOrdinal(a.path, b.path));
  const usedSubjects = new Set();
  const usedLeaves = new Set();
  const reservedIds = new Set(reservedQuestions.map((item) => item.id));
  const reservedStems = new Set(reservedQuestions.map((item) => questionStem(item.question)));
  const checkedLeaves = new Map();
  const remainingChecks = leafCheckBudgets(leaves);
  const steps = {};

  async function select(quiz) {
    for (const tier of [0, 1, 2]) {
      for (const leaf of leaves) {
        if (diversity(leaf, usedSubjects, usedLeaves) !== tier) continue;
        if (!checkedLeaves.has(leaf.path)) {
          const remaining = remainingChecks.get(leaf.subject);
          if (!remaining) continue;
          remainingChecks.set(leaf.subject, remaining - 1);
          checkedLeaves.set(leaf.path, await getItems(leaf).catch(() => null));
        }
        const items = checkedLeaves.get(leaf.path);
        const index = items?.findIndex((item) =>
          isUsable(item, quiz) && !reservedIds.has(item.id) && !reservedStems.has(questionStem(item.question)));
        if (index == null || index < 0) continue;

        const item = items[index];
        usedSubjects.add(leaf.subject);
        usedLeaves.add(leaf.path);
        reservedIds.add(item.id);
        reservedStems.add(questionStem(item.question));
        return {
          leaf,
          item,
          position: String(index + 1),
          rankingReason: fallback ?? (rankings.has(leaf.subject)
            ? `Ranked subject (${rank(leaf)} among eligible subjects)`
            : "No usable ranked subject in this diversity tier; using catalog coverage"),
          diversityReason: diversityReasons[tier],
        };
      }
    }
    return null;
  }

  function unavailable() {
    const reason = taxonomyError ?? (checkedLeaves.size < leaves.length
      ? "No usable distinct public question within the catalog check budget"
      : "No usable distinct public question was available");
    return { status: "unavailable", reason };
  }

  function planned(choice, route, displaysItem, expectedChild) {
    const { leaf, item, rankingReason, diversityReason } = choice;
    return {
      status: "planned",
      route,
      leafPath: leaf.path,
      publicItemCount: leaf.publicItemCount,
      rankingReason,
      diversityReason,
      questionIds: displaysItem ? [item.id] : [],
      ...(displaysItem && { question: item.question }),
      ...(expectedChild && { expectedChild }),
    };
  }

  const navigation = await select(false);
  if (navigation) {
    const { leaf, position } = navigation;
    const subjectPath = `/categories/${encodeURIComponent(leaf.subject)}`;
    const topicPath = `${subjectPath}/${encodeURIComponent(leaf.topic)}`;
    steps[NAV_STEPS[0]] = planned(navigation, subjectPath, false, leaf.topic);
    steps[NAV_STEPS[1]] = planned(navigation, topicPath, false, leaf.subtopic);
    steps[NAV_STEPS[2]] = planned(navigation, listRoute(leaf.path, position, false), true);
  } else {
    for (const slug of NAV_STEPS) steps[slug] = unavailable();
  }

  for (const [slug, mode] of [
    ["items-add-to-collection", "list"], ["mode-flashcards", "explore"], ["mode-quiz", "quiz"],
  ]) {
    const choice = await select(mode === "quiz");
    if (!choice) {
      steps[slug] = unavailable();
      continue;
    }
    const route = mode === "list"
      ? listRoute(choice.leaf.path, choice.position, true)
      : studyRoute(mode, choice.leaf, choice.item.id);
    steps[slug] = planned(choice, route, true);
  }

  return { coverageOrder: COVERAGE_ORDER, popularityFallback: fallback, steps };
}

/** Include selection metadata in failures.json without copying catalog question text into the report. */
export function guideSelection(plan, slug) {
  const step = plan?.steps[slug];
  if (!step) return undefined;
  if (step.status === "unavailable") return step;
  return {
    status: step.status,
    route: step.route,
    leafPath: step.leafPath,
    publicItemCount: step.publicItemCount,
    rankingReason: step.rankingReason,
    diversityReason: step.diversityReason,
    questionIds: step.questionIds,
  };
}

export function writeGuidePlan(root, plan) {
  const filename = path.join(root, "capture-plan.json");
  const temporary = `${filename}.${process.pid}.tmp`;
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, filename);
}

export function readGuidePlan(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "capture-plan.json"), "utf8"));
}

export function unavailableGuideShot(slug, step) {
  const failed = { status: "failed", error: step.reason };
  return { slug, status: "failed", attempts: 0, error: step.reason, themes: { dark: failed, light: failed } };
}
