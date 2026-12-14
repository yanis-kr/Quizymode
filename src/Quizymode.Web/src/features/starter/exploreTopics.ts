import type { ItemResponse } from "@/types/api";
import { categoryNameToSlug } from "@/utils/categorySlug";

export interface ExploreTopic {
  /** `{categorySlug}/{keywordSlug}`; also the analytics click context after `next:`. */
  id: string;
  categorySlug: string;
  category: string;
  /** The item's first navigation keyword; the starter endpoint lists it first. */
  keyword: string;
}

/** Up to `count` distinct topics of the played questions, in run order (#1083, AC 3.0.28). */
export function pickExploreTopics(run: ItemResponse[], count = 3): ExploreTopic[] {
  const topics: ExploreTopic[] = [];
  for (const item of run) {
    if (topics.length === count) break;
    const category = item.category.trim();
    const keyword = item.keywords[0]?.name.trim() ?? "";
    const categorySlug = categoryNameToSlug(category);
    const keywordSlug = categoryNameToSlug(keyword);
    if (!categorySlug || !keywordSlug) continue;
    const id = `${categorySlug}/${keywordSlug}`;
    if (!topics.some((topic) => topic.id === id)) topics.push({ id, categorySlug, category, keyword });
  }
  return topics;
}
