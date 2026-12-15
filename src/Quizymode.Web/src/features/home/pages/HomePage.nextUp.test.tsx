import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import HomePage from "./HomePage";
import { describeNextUp } from "../useNextUp";
import { categoriesApi } from "@/api/categories";
import { recentlyAddedApi } from "@/api/recentlyAdded";
import { featuredApi } from "@/api/featured";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import {
  recordGuestCompletion,
  resetGuestHistoryMemoryForTests,
} from "@/features/guestHistory/guestHistoryStorage";
import { recordLocalDailyCompletion, utcToday } from "@/features/learningLoop/localLearningState";
import { addLocalReviewItems } from "@/features/learningLoop/localReviewList";

vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/recentlyAdded", () => ({ recentlyAddedApi: { get: vi.fn() } }));
vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));
vi.mock("@/api/learningLoop", () => ({
  interestsApi: { popularCategories: vi.fn().mockResolvedValue([]), get: vi.fn(), replace: vi.fn() },
  reviewQueueApi: { getSummary: vi.fn() },
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

const guest = { isAuthenticated: false, runIdentityKey: "guest", currentIdentityKey: "guest" };

function completeQuiz(): void {
  recordGuestCompletion(
    {
      runId: "run-1",
      scope: { kind: "category", category: "geography", navigationKeywords: ["flags"], filterKeywords: [] },
      completedAt: new Date(Date.now() - 60_000).toISOString(),
      correct: 3,
      total: 5,
      missedItemIds: [],
    } as never,
    guest,
  );
}

describe("HomePage Next up (#670, AC 3.31)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    resetGuestHistoryMemoryForTests();
    vi.mocked(categoriesApi.getAll).mockResolvedValue({ categories: [] });
    vi.mocked(recentlyAddedApi.get).mockResolvedValue({ entries: [] });
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] });
  });

  it("AC 3.31.4 keeps the first-visit hero when no quiz was completed", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: /learn something new in five questions/i })).toBeInTheDocument();
    expect(screen.queryByTestId("next-up-card")).not.toBeInTheDocument();
  });

  it("AC 3.31.1 replaces the hero with one Next up card that plays a 5-question quiz", () => {
    completeQuiz();
    renderPage();
    const card = screen.getByTestId("next-up-card");
    expect(within(card).getByText("Next up")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /play a 5-question quiz/i })).toHaveAttribute("href", "/start");
    expect(within(card).getByRole("link", { name: "Play a game" })).toHaveAttribute("href", "/games");
    expect(screen.queryByTestId("next-up-today")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /learn something new in five questions/i })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/daily quiz|today's set/i);
    expect(document.querySelector('a[href="/daily"]')).toBeNull();
  });

  it("AC 3.31.2 shows the done-today state line on the returning card once today is counted (#1113)", () => {
    completeQuiz();
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    renderPage();
    expect(screen.getByTestId("next-up-today")).toHaveTextContent(
      "Done today · 1-day streak. Come back tomorrow to keep it going.",
    );
  });

  it("AC 3.31.2 a returning visitor with a last topic and today counted sees the topic action, the state line and one /start link (#1113)", () => {
    completeQuiz();
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    renderPage();
    const card = screen.getByTestId("next-up-card");
    expect(within(card).getByRole("link", { name: /play the next topic/i })).toBeInTheDocument();
    expect(screen.getByTestId("next-up-today")).toBeInTheDocument();
    const start = within(card).getAllByRole("link").filter((link) => link.getAttribute("href") === "/start");
    expect(start).toHaveLength(1);
    expect(start[0]).toHaveTextContent("Play another 5");
  });

  it("AC 3.31.2 names the start action Play another 5 once today is counted (#1113)", () => {
    expect(describeNextUp({ kind: "start", playedToday: false })).toMatchObject({ action: "Play a 5-question quiz", to: "/start" });
    expect(describeNextUp({ kind: "start", playedToday: true })).toMatchObject({ action: "Play another 5", to: "/start" });
  });

  it("AC 3.0.36 does not show a Fun expressions link inside the Next up card (#1116)", () => {
    completeQuiz();
    renderPage();
    const card = screen.getByTestId("next-up-card");
    expect(within(card).queryByRole("link", { name: /Fun expressions/ })).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent("Fun expressions");
  });

  it("AC 3.31.2 moves to saved mistakes once today is counted, then to the last topic", () => {
    completeQuiz();
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    addLocalReviewItems(["00000000-0000-4000-8000-000000000001"]);
    const first = renderPage();
    expect(within(screen.getByTestId("next-up-card")).getByRole("link", { name: /review mistakes/i })).toHaveAttribute("href", "/review");
    first.unmount();

    localStorage.removeItem("quizymode.review.v1");
    renderPage();
    // AC 3.4.12 (#922): the topic choice speaks of topics and questions.
    expect(screen.getByTestId("next-up-card")).toHaveTextContent("Fresh questions from");
    expect(within(screen.getByTestId("next-up-card")).getByRole("link", { name: /play the next topic/i })).toHaveAttribute(
      "href",
      "/quiz/geography?nav=flags&keywords=flags",
    );
  });
});
