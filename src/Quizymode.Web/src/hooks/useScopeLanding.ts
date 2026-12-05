import { useQuery } from "@tanstack/react-query";
import { featuredApi } from "@/api/featured";
import { itemsApi } from "@/api/items";
import { categoryDisplayName, keywordDisplayName } from "@/utils/categorySlug";
import { promotedScopeDescription, promotedScopePage } from "@/utils/promotedScopes";

export type LandingLoadState = "loading" | "ready" | "error";

const AI_FLUENCY_SCOPE = "exams/anthropic/ai-fluency";
const AI_FLUENCY_TITLE = "Anthropic AI Fluency: Framework and foundations";
const AI_FOUNDATIONS_SCOPE = "exams/openai/ai-foundations";
const AI_FOUNDATIONS_TITLE = "OpenAI Academy AI Foundations";
const IBM_AI_FUNDAMENTALS_SCOPE = "exams/ibm/ai-fundamentals";
const IBM_AI_FUNDAMENTALS_TITLE = "IBM SkillsBuild Artificial Intelligence Fundamentals";
const GENAI_FUNDAMENTALS_SCOPE = "exams/gcp/genai-fundamentals";
const GENAI_FUNDAMENTALS_TITLE = "Google Cloud Beginner: Introduction to Generative AI";

export interface ScopeLandingInput {
  categoryName: string | null;
  categorySlug: string | undefined;
  /** Navigation (path) keywords: 0 to 2. */
  nav: string[];
  /** Names and descriptions of the path keywords, in path order, when loaded. */
  keywordDescriptions?: { name: string; description: string | null }[];
  categoryDescription?: string | null;
  /** False on the /categories index and the "all" scope: nothing is fetched there. */
  enabled: boolean;
}

export interface ScopeLanding {
  title: string;
  description: string | null;
  /** Tab title and meta description, set only for scopes with a static page (#723). */
  seoTitle?: string;
  seoDescription?: string;
  /** Unfiltered number of questions in the scope. */
  count: number | undefined;
  countState: LandingLoadState;
}

const sameText = (a: string | null | undefined, b: string | null | undefined): boolean =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/**
 * Data for the set landing header (#646). The count is the UNFILTERED scope count: a dedicated page-size-1 request
 * for the category plus path keywords, so it is independent of the search and rating filters and of the Sets/List
 * view (the List query only runs in the List view and follows the filters). Cached by scope.
 */
export function useScopeLanding(input: ScopeLandingInput): ScopeLanding {
  const { categoryName, categorySlug, nav, keywordDescriptions, categoryDescription, enabled } = input;
  const active = enabled && !!categoryName;

  // Same key and options as the Home page, so the catalog is usually already cached.
  const featuredQuery = useQuery({
    queryKey: ["home", "featured"],
    queryFn: () => featuredApi.get(),
    enabled: active,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const countQuery = useQuery({
    queryKey: ["scopeCount", categoryName, nav],
    queryFn: async () => {
      const response = await itemsApi.getAll(
        categoryName ?? undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        1,
        { navigationKeywords: nav.length > 0 ? nav : undefined }
      );
      return response.totalCount;
    },
    enabled: active,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const featuredSet = featuredQuery.data?.sets.find(
    (s) =>
      sameText(s.categorySlug, categorySlug) &&
      sameText(s.navKeyword1, nav[0]) &&
      sameText(s.navKeyword2, nav[1])
  );

  const deepest = keywordDescriptions && nav.length > 0 ? keywordDescriptions[nav.length - 1] : undefined;
  const deepestName = deepest?.name || nav[nav.length - 1];
  const scopePath = categorySlug ? [categorySlug, ...nav].join("/") : null;
  // A scope with a static page keeps that page's heading, so it wins over a Featured set name (#723).
  const page = scopePath ? promotedScopePage(scopePath) : null;
  const title =
    page?.h1 ??
    (scopePath === AI_FLUENCY_SCOPE ? AI_FLUENCY_TITLE : undefined) ??
    (scopePath === AI_FOUNDATIONS_SCOPE ? AI_FOUNDATIONS_TITLE : undefined) ??
    (scopePath === IBM_AI_FUNDAMENTALS_SCOPE ? IBM_AI_FUNDAMENTALS_TITLE : undefined) ??
    (scopePath === GENAI_FUNDAMENTALS_SCOPE ? GENAI_FUNDAMENTALS_TITLE : undefined) ??
    featuredSet?.displayName ??
    (nav.length > 0 && deepestName
      ? keywordDisplayName(deepestName)
      : categoryDisplayName(categoryName ?? categorySlug ?? ""));

  const keywordDescription = deepest?.description?.trim() || null;
  // Promoted scopes get a hand-written one-sentence description first (#714); the taxonomy text is the fallback.
  const promoted = scopePath ? promotedScopeDescription(scopePath) : null;
  const description = promoted ?? keywordDescription ?? (nav.length === 0 ? categoryDescription?.trim() || null : null);

  const countState: LandingLoadState = countQuery.isError ? "error" : countQuery.isSuccess ? "ready" : "loading";

  return {
    title,
    description,
    seoTitle: page?.title,
    seoDescription: page?.description,
    count: countQuery.data,
    countState,
  };
}
