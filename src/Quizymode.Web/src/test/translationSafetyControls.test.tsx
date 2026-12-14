import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GameMisses } from "@/features/games/GameMisses";
import { TopicPicker } from "@/features/interests/TopicPicker";
import { TestRunView } from "@/features/items/quiz/test/TestRunView";
import { BossFightHeader } from "@/features/learningLoop/BossFightHeader";
import { FavoriteCollectionButton } from "@/features/collections/components/FavoriteCollectionButton";
import { ExploreRenderer } from "@/components/study/ExploreRenderer";
import type { ItemResponse } from "@/types/api";
import { simulateTranslation, visibleText } from "./simulateTranslation";

// Controls whose icon or mark appears next to the label (#1090): under translation React must never have to insert
// or remove an element next to a bare text node it no longer owns.

const review = vi.hoisted(() => ({
  value: { isGuest: false, isPending: false, attempted: false, failed: 0, added: 0, canAdd: true, addAll: vi.fn() },
}));
vi.mock("@/features/games/useAddMissesToReview", () => ({
  useAddMissesToReview: () => review.value,
  describeAddResult: () => "",
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false, userId: null }),
}));

const favorites = vi.hoisted(() => ({ favorite: false }));
vi.mock("@/features/collections/useFavoriteCollections", () => ({
  FAVORITE_COLLECTIONS_LIMIT_MESSAGE: "limit",
  useFavoriteCollections: () => ({
    isFavorite: () => favorites.favorite,
    toggle: vi.fn(),
    status: "ready",
    saving: false,
  }),
}));

const item = {
  id: "1",
  category: "exams",
  isPrivate: false,
  question: "First question",
  correctAnswer: "Alpha",
  incorrectAnswers: ["Bravo"],
  explanation: "",
  createdAt: "2026-01-01",
} as ItemResponse;

describe("controls with a mark beside the label under browser translation", () => {
  afterEach(() => {
    favorites.favorite = false;
    review.value = { ...review.value, attempted: false, added: 0 };
  });

  it("marks a flashcard grade as chosen", () => {
    const card = (grade: "got-it" | undefined) => (
      <ExploreRenderer item={item} isFlipped onFlippedChange={() => {}} grade={grade} onGrade={() => {}} />
    );
    const { container, rerender } = render(card(undefined));
    simulateTranslation(container);

    expect(() => rerender(card("got-it"))).not.toThrow();
  });

  it("shows the check once game misses are saved", () => {
    const misses = [{ id: "1", question: "First question", answer: "Alpha" }];
    const { container, rerender } = render(<GameMisses runId="run" misses={misses} />);
    simulateTranslation(container);

    review.value = { ...review.value, attempted: true, added: 1 };

    expect(() => rerender(<GameMisses runId="run" misses={misses} />)).not.toThrow();
    expect(visibleText(container)).toContain("Added");
  });

  it("swaps the favorite heart", () => {
    const view = () => <FavoriteCollectionButton collectionId="c" />;
    const { container, rerender } = render(view());
    simulateTranslation(container);

    favorites.favorite = true;

    expect(() => rerender(view())).not.toThrow();
    expect(visibleText(container)).toContain("Remove from favorites");
  });

  it("marks a chosen topic", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TopicPicker
          initial={[]}
          status="ready"
          saving={false}
          error={false}
          onSave={() => {}}
          retrying={false}
          onRetry={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>
      </QueryClientProvider>,
    );
    simulateTranslation(container);
    const first = screen.getAllByRole("checkbox")[0]!;

    fireEvent.click(first);

    expect(first).toBeChecked();
    expect(visibleText(container)).toContain("✓");
  });

  it("flags a Test question", () => {
    const view = (flagged: string[]) => (
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <TestRunView
            run={{ runId: "run", flagged, outcomes: {}, skipped: [], itemIds: [item.id] } as never}
            items={[item]}
            currentIndex={0}
            remainingSec={null}
            shell={{ isAuthenticated: false } as never}
            pictures={{ unavailableIds: () => [], isBlocked: () => false, controlsFor: () => undefined } as never}
            onPrev={() => {}}
            onNext={() => {}}
            onJump={() => {}}
            onAnswer={() => {}}
            onToggleFlag={() => {}}
            onSubmit={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { container, rerender } = render(view([]));
    simulateTranslation(container);

    expect(() => rerender(view([item.id]))).not.toThrow();
  });

  it("updates the boss fight hit points", () => {
    const view = (hp: number) => <BossFightHeader hp={hp} maxHp={10} hitCount={0} flash={null} dueCount={12} />;
    const { container, rerender } = render(view(10));
    simulateTranslation(container);

    rerender(view(9));

    expect(visibleText(container)).toContain("9 / 10 HP");
  });
});
