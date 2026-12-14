import { Link } from "react-router-dom";
import { trackEventOnce } from "@/features/analytics/analyticsEvents";
import { ExploreNextTiles, type ExploreNextTile } from "@/components/study/ExploreNextTiles";
import { buildGuestPracticePath } from "@/features/guestHistory/guestHistoryLinks";
import type { ItemResponse } from "@/types/api";
import { categoryDisplayName, keywordLabel } from "@/utils/categorySlug";
import { pickExploreTopics } from "./exploreTopics";

interface StarterEndCardsProps {
  /** The finished run's questions in order; the cards come from their topics. */
  run: ItemResponse[];
  runId: string;
}

/**
 * "Explore next" (#462, #1083, AC 3.0.28): up to three topics the player just saw, plus Explore all topics. Each click
 * sends starter_next_clicked once per run (position 1-3 cards, 5 explore all; 4 is Another random five).
 */
export function StarterEndCards({ run, runId }: StarterEndCardsProps) {
  const track = (position: number, topicId: string | null) =>
    trackEventOnce(runId, {
      name: "starter_next_clicked",
      runId,
      position,
      contextType: "home",
      contextId: topicId ? `next:${topicId}` : "starter",
    });

  const tiles: ExploreNextTile[] = pickExploreTopics(run).map((topic) => {
    const quizPath = buildGuestPracticePath({
      kind: "category",
      categorySlug: topic.categorySlug,
      navigationKeywords: [topic.keyword],
      filterKeywords: [],
    });
    return {
      id: topic.id,
      label: keywordLabel(topic.keyword),
      copy: categoryDisplayName(topic.category),
      cta: "Play this topic",
      to: `${quizPath}&size=5`,
    };
  });

  return (
    <ExploreNextTiles
      heading="Explore next"
      tiles={tiles}
      onSelect={(position, id) => track(position, id)}
      footer={
        <div className="mt-3 text-center">
          <Link
            to="/categories"
            onClick={() => track(5, null)}
            className="inline-block rounded-md border border-gray-300 px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
          >
            Explore all topics
          </Link>
        </div>
      }
    />
  );
}
