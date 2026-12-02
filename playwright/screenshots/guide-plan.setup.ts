import fs from "node:fs";
import { test as setup } from "../fixtures";
import { buildGuidePlan, CANDIDATE_PAGE_SIZE, FIXED_KEYWORD_FILTER_SCOPE } from "../../scripts/user-guide-plan.js";
import { projectRoot } from "../../scripts/generate-user-guide.js";
import { FIXED_GUIDE_QUESTION_IDS, STARTER_QUESTION_STEM_BY_ID } from "./starter-pool";
import { writeSharedGuidePlan } from "./guide-plan";

function apiBaseForCapture(baseURL: string): string {
  if (process.env.USER_GUIDE_API_BASE_URL) return process.env.USER_GUIDE_API_BASE_URL;
  const target = new URL(baseURL);
  if (target.origin === "https://www.quizymode.com") {
    const config = fs.readFileSync(`${projectRoot}/src/Quizymode.Web/.env.production`, "utf8");
    const api = /^VITE_API_URL=(\S+)/m.exec(config)?.[1];
    if (!api) throw new Error("The production frontend has no VITE_API_URL");
    return api;
  }
  return new URL("/api", target).href;
}

setup("plan guide content from the anonymous catalog", async ({ request, baseURL }) => {
  const api = apiBaseForCapture(baseURL!).replace(/\/$/, "");

  async function get<T>(route: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const response = await request.get(`${api}/${route}`, { params, timeout: 3_000, maxRedirects: 0 });
    try {
      if (!response.ok()) throw new Error(`GET /${route} returned HTTP ${response.status()}`);
      return await response.json() as T;
    } finally {
      await response.dispose();
    }
  }

  type PlanQuestion = { id: string; question: string };
  type PublicItem = PlanQuestion & {
    isPrivate: boolean;
    correctAnswer: string;
    incorrectAnswers?: string[];
  };
  async function getItems(category: string, nav: string[], pageSize: number, keyword?: string) {
    const { items } = await get<{ items: PublicItem[] }>("items", {
      category, nav: nav.join(","), page: 1, pageSize, isPrivate: false,
      ...(keyword ? { keywords: keyword } : {}),
    });
    if (!Array.isArray(items)) throw new Error("Catalog response has no item list");
    return items;
  }

  const { category, nav, keywords, pageSize } = FIXED_KEYWORD_FILTER_SCOPE;
  const [taxonomyResult, popularityResult, ...keywordResults] = await Promise.allSettled([
    get<{ categories: unknown[] }>("taxonomy"),
    get<{ categories: string[] }>("home/popular-categories"),
    // Reserve any of the existing fixed filter pages that can be selected at capture time.
    ...keywords.map((keyword) => getItems(category, nav, pageSize, keyword)),
  ]);
  const fixedQuestions = Object.values(FIXED_GUIDE_QUESTION_IDS).flat().map((id) => ({
    id,
    question: STARTER_QUESTION_STEM_BY_ID[id],
  }));
  const filterQuestions = keywordResults.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  const taxonomy = taxonomyResult.status === "fulfilled" && Array.isArray(taxonomyResult.value.categories)
    ? taxonomyResult.value
    : null;
  const plan = await buildGuidePlan({
    taxonomy,
    taxonomyError: taxonomy ? undefined : "The anonymous taxonomy could not be loaded",
    popularity: popularityResult.status === "fulfilled" && Array.isArray(popularityResult.value.categories)
      ? popularityResult.value.categories
      : null,
    reservedQuestions: [...fixedQuestions, ...filterQuestions],
    getItems: (leaf: { category: string; topic: string; subtopic: string }) =>
      getItems(leaf.category, [leaf.topic, leaf.subtopic], CANDIDATE_PAGE_SIZE),
  });
  writeSharedGuidePlan(plan);
});
