import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { starterApi } from "@/api/starter";
import { recordAuthenticatedCompletion } from "@/features/studySessions/recordStudySession";
import { trackEventOnce } from "@/features/analytics/analyticsEvents";
import {
  readGuestHistory,
  resetGuestHistoryMemoryForTests,
} from "@/features/guestHistory/guestHistoryStorage";
import { readLocalReviewList } from "@/features/learningLoop/localReviewList";
import { SHOWN_MILESTONES_STORAGE_KEY } from "@/features/learningLoop/streakMilestones";
import { hasPendingDailyCompletion, readDailyCompletions, recordLocalDailyCompletion, utcToday } from "@/features/learningLoop/localLearningState";
import StarterQuizPage from "./StarterQuizPage";
import { readStarterHistory, STARTER_HISTORY_STORAGE_KEY } from "./starterHistory";
import { STARTER_RUN_STORAGE_KEY as STORAGE_KEY } from "./starterRunStorage";
import { guid, starterItems } from "./starterTestUtils";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
// Starter flag pictures use placeholder keys; resolve them so the picture loads in the Skip test.
vi.mock("@/media/curatedImages", () => ({ resolveCuratedImage: () => "/assets/m/flag.webp" }));
vi.mock("@/api/starter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/starter")>()),
  starterApi: { getQuestions: vi.fn(), complete: vi.fn(), getStreak: vi.fn() },
}));
vi.mock("@/features/studySessions/recordStudySession", () => ({
  recordAuthenticatedCompletion: vi.fn().mockResolvedValue(true),
  saveStudySession: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/features/analytics/analyticsEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/analytics/analyticsEvents")>()),
  trackEventOnce: vi.fn(),
  trackEventDeferredOnce: vi.fn(),
  flushDeferredAnalyticsEvents: vi.fn(),
}));

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function pageTree(queryClient: QueryClient) {
  return (
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/start"]}>
          <Routes>
            <Route path="/start" element={<StarterQuizPage />} />
            <Route path="*" element={<LocationDisplay />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(pageTree(queryClient));
  return { ...view, rerenderPage: () => view.rerender(pageTree(queryClient)) };
}

async function answer(correct: boolean) {
  const button = await screen.findByRole("button", { name: correct ? /Right / : /Wrong / });
  fireEvent.click(button);
}

async function finishRun() {
  for (let question = 1; question <= 5; question += 1) {
    await answer(true);
    fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
  }
  await screen.findByRole("heading", { name: "Quiz complete" });
}

const getQuestions = vi.mocked(starterApi.getQuestions);

/** The same five with a flag picture in slot 1. */
function withPicture() {
  return starterItems().map((item, index) =>
    index === 0 ? { ...item, questionImage: { key: "k", altText: "flag" } } : item,
  );
}

describe("StarterQuizPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    window.sessionStorage.clear();
    resetGuestHistoryMemoryForTests();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    getQuestions.mockReset();
    getQuestions.mockResolvedValue(starterItems());
    vi.mocked(starterApi.complete).mockReset();
    vi.mocked(starterApi.complete).mockResolvedValue({ created: true, streak: 1 });
    vi.mocked(starterApi.getStreak).mockReset();
    vi.mocked(starterApi.getStreak).mockResolvedValue(null);
  });

  it("AC 18.3.1 makes one request and plays the five questions in slot order", async () => {
    renderPage();
    for (let question = 1; question <= 5; question += 1) {
      expect(await screen.findByText(`Slot question ${question}`)).toBeInTheDocument();
      await answer(true);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    await screen.findByRole("heading", { name: "Quiz complete" });

    expect(getQuestions).toHaveBeenCalledTimes(1);
    expect(readStarterHistory().seen.map((entry) => entry.id).sort()).toEqual([1, 2, 3, 4, 5].map(guid));
  });

  it("AC 18.3.1 sends the seen and answered ids with the request", async () => {
    const at = Date.now();
    window.localStorage.setItem(
      STARTER_HISTORY_STORAGE_KEY,
      JSON.stringify({ version: 2, seen: [{ id: guid(7), at }, { id: guid(8), at }], answered: [{ id: guid(8), at }] }),
    );
    renderPage();
    await screen.findByText("Question 1 of 5");

    expect(getQuestions).toHaveBeenCalledWith({ seen: [guid(7), guid(8)], answered: [guid(8)] });
  });

  it("AC 3.0.29 a first run migrates the v1 seen list into the request", async () => {
    window.localStorage.setItem("quizymode.starter.v1", JSON.stringify({ version: 1, seen: [guid(7)] }));
    renderPage();
    await screen.findByText("Question 1 of 5");

    expect(getQuestions).toHaveBeenCalledWith({ seen: [guid(7)], answered: [] });
  });

  it("AC 3.0.29 records answers as they are given, so an abandoned run still counts", async () => {
    renderPage();
    await answer(true);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await answer(false);

    const history = readStarterHistory();
    expect(history.seen.map((entry) => entry.id)).toEqual([guid(1), guid(2)]);
    expect(history.answered.map((entry) => entry.id)).toEqual([guid(1)]);
  });

  it("AC 18.3.1 shows the repeat notice only when all five were already in the history", async () => {
    const at = Date.now();
    const entries = [1, 2, 3, 4].map((n) => ({ id: guid(n), at }));
    window.localStorage.setItem(
      STARTER_HISTORY_STORAGE_KEY,
      JSON.stringify({ version: 2, seen: entries, answered: [] }),
    );
    const partial = renderPage();
    await screen.findByText("Question 1 of 5");
    expect(screen.queryByTestId("starter-repeat-notice")).not.toBeInTheDocument();
    partial.unmount();

    window.sessionStorage.clear();
    window.localStorage.setItem(
      STARTER_HISTORY_STORAGE_KEY,
      JSON.stringify({ version: 2, seen: entries.slice(0, 3), answered: [{ id: guid(4), at }, { id: guid(5), at }] }),
    );
    renderPage();
    expect(await screen.findByTestId("starter-repeat-notice")).toBeInTheDocument();
  });

  it("offers Retry and Browse topics when the request fails, and Retry asks again", async () => {
    getQuestions.mockRejectedValueOnce(new Error("down"));
    renderPage();

    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByRole("link", { name: "Browse topics" })).toHaveAttribute("href", "/categories");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.queryByTestId("location")).not.toBeInTheDocument();
    fireEvent.click(retry);

    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect(getQuestions).toHaveBeenCalledTimes(2);
  });

  it("treats an answer without five questions as a failure (AC 3.0.2)", async () => {
    const { starterApi: real } = await vi.importActual<typeof import("@/api/starter")>("@/api/starter");
    const { apiClient } = await import("@/api/client");
    const get = vi.spyOn(apiClient, "get").mockResolvedValue({ data: { items: starterItems().slice(0, 4) } });

    await expect(real.getQuestions()).rejects.toThrow();
    get.mockRestore();
  });

  it("says Still loading at 4 seconds and gives up at 8", async () => {
    vi.useFakeTimers();
    try {
      getQuestions.mockReturnValue(new Promise(() => undefined));
      renderPage();

      await act(() => vi.advanceTimersByTimeAsync(3999));
      expect(screen.queryByText("Still loading. One moment.")).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByText("Still loading. One moment.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("AC 18.3.2 restores the same five questions after a reload without asking the server again (AC 3.0.32)", async () => {
    const first = renderPage();
    await screen.findByText("Slot question 1");
    first.unmount();
    getQuestions.mockClear();

    renderPage();
    expect(await screen.findByText("Slot question 1")).toBeInTheDocument();
    expect(screen.getByText("Question 1 of 5")).toBeInTheDocument();
    expect(getQuestions).not.toHaveBeenCalled();
  });

  it("AC 18.3.2 discards a stored run of the old version and loads a new one", async () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 2, nonce: "old", entries: starterItems(20).map((item) => ({ item, world: "flags", wowLine: "x" })) }),
    );
    renderPage();

    expect(await screen.findByText("Slot question 1")).toBeInTheDocument();
    expect(getQuestions).toHaveBeenCalledTimes(1);
  });

  it("AC 3.0.35 has exactly one h1 while loading, on the question view, and on the results view", async () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    await screen.findByText("Question 1 of 5");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Play a 5-question quiz");

    await finishRun();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("shows a loading status, then five questions", async () => {
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Loading your quiz");

    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "quick_quiz_started", contextType: "home", contextId: "starter", total: 5 }),
    );
  });

  it("replaces the options with a wow card in a live region, focuses Next, and Enter advances exactly once", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await answer(true);

    const card = await screen.findByTestId("answer-feedback-card");
    expect(card).toHaveTextContent("Correct!");
    expect(card).toHaveTextContent("Answer: Right 1");
    expect(card).toHaveTextContent("Did you know?");
    expect(card).toHaveTextContent("Why 1");
    expect(card.closest("[aria-live='polite']")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("group", { name: "Answer options" })).not.toBeInTheDocument();
    // Exactly one "Answer:" line: the card's. A leftover blue "Correct Answer:" box would make it two.
    expect((document.body.textContent ?? "").match(/Answer: /g)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Previous" })).not.toBeInTheDocument();

    const next = screen.getByRole("button", { name: "Next" });
    await waitFor(() => expect(next).toHaveFocus());
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Question 2 of 5")).toBeInTheDocument();
    expect(screen.queryByText("Question 3 of 5")).not.toBeInTheDocument();
    expect(screen.queryByTestId("answer-feedback-card")).not.toBeInTheDocument();
  });

  it("explains a wrong answer and advances when the card itself is tapped", async () => {
    renderPage();
    await answer(false);

    const card = await screen.findByTestId("answer-feedback-card");
    expect(card).toHaveTextContent("Not quite.");
    expect(card).toHaveTextContent("You picked: Wrong 1");
    fireEvent.click(card);

    expect(await screen.findByText("Question 2 of 5")).toBeInTheDocument();
  });

  it("marks each question as seen when it is shown, not before", async () => {
    renderPage();
    await screen.findByText("Question 1 of 5");

    expect(readStarterHistory().seen).toHaveLength(1);
    await answer(true);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("Question 2 of 5");
    expect(readStarterHistory().seen).toHaveLength(2);
  });

  it("AC 18.3.3 finishes with a one-line score, three explore cards, and records a source-less guest run", async () => {
    renderPage();
    for (let question = 1; question <= 5; question += 1) {
      await answer(question !== 3);
      const next = await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" });
      fireEvent.click(next);
    }

    expect(await screen.findByRole("heading", { name: "Quiz complete" })).toBeInTheDocument();
    expect(screen.getByText("You got 4 of 5.")).toBeInTheDocument();
    expect(screen.getAllByText("Quiz complete")).toHaveLength(1);
    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "quiz_completed", contextType: "home", contextId: "starter", score: 4, total: 5 }),
    );

    const cards = screen.getByRole("list");
    const links = Array.from(cards.querySelectorAll("a"));
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute(
      "href",
      "/quiz/geography?nav=flags&keywords=flags&size=5",
    );
    expect(links[1]).toHaveAttribute("href", "/quiz/geography?nav=maps&keywords=maps&size=5");
    expect(links[2]).toHaveAttribute("href", "/quiz/humanities?nav=quotes&keywords=quotes&size=5");
    expect(screen.getByRole("link", { name: "Explore all topics" })).toHaveAttribute("href", "/categories");
    expect(screen.getByRole("button", { name: "Another random five" })).toBeInTheDocument();
    expect(screen.queryByText(/% correct/)).not.toBeInTheDocument();

    const history = readGuestHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ correct: 4, total: 5, source: null });
    expect(history[0]?.missedItemIds).toHaveLength(1);
  });

  it("AC 18.3.4 sends starter_next_clicked once with the topic of the explore card that is tapped", async () => {
    renderPage();
    await finishRun();

    fireEvent.click(screen.getByRole("link", { name: /Flags/ }));

    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "starter_next_clicked", position: 1, contextType: "home", contextId: "next:geography/flags" }),
    );
    expect(vi.mocked(trackEventOnce).mock.calls.filter(([, event]) => event.name === "starter_next_clicked")).toHaveLength(1);
  });

  it("sends starter_next_clicked at position 5 for Explore all topics", async () => {
    renderPage();
    await finishRun();

    fireEvent.click(screen.getByRole("link", { name: "Explore all topics" }));

    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "starter_next_clicked", position: 5, contextType: "home" }),
    );
  });

  it("AC 18.3.3 Another random five asks for a new run and reports position 4", async () => {
    getQuestions.mockResolvedValueOnce(starterItems()).mockResolvedValueOnce(starterItems(11));
    renderPage();
    await finishRun();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Another random five" }));
    });

    expect(await screen.findByText("Slot question 11")).toBeInTheDocument();
    expect(getQuestions).toHaveBeenCalledTimes(2);
    expect(getQuestions.mock.calls[1]?.[0]?.seen).toContain(guid(5));
    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "starter_next_clicked", position: 4, contextType: "home", contextId: "starter" }),
    );
  });

  it("AC 18.3.3 shares /start", async () => {
    renderPage();
    await finishRun();
    fireEvent.click(screen.getByRole("button", { name: "Share result" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog.innerHTML).toContain("/start?utm_source=share");
  });

  it("saves a signed-in run through the study-session API with no browse source", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    renderPage();
    for (let question = 1; question <= 5; question += 1) {
      await answer(true);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    await screen.findByRole("heading", { name: "Quiz complete" });

    expect(recordAuthenticatedCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        correct: 5,
        total: 5,
        scope: { kind: "collection", collectionId: "starter" },
        correctItemIds: [1, 2, 3, 4, 5].map(guid),
      }),
    );
    expect(readGuestHistory()).toHaveLength(0);
  });

  it("forgets the saved run when it completes, so the next visit composes a fresh five", async () => {
    renderPage();
    await finishRun();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("puts Review mistakes above the Explore next cards on the results screen (AC 3.0.33)", async () => {
    renderPage();
    await answer(false);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    for (let question = 2; question <= 5; question += 1) {
      await answer(true);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    await screen.findByRole("heading", { name: "Quiz complete" });

    const review = screen.getByRole("button", { name: "Review mistakes" });
    const explore = screen.getByRole("heading", { name: "Explore next" });
    expect(review.compareDocumentPosition(explore) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("does not offer Skip on a picture question once it is answered (AC 3.21.10)", async () => {
    getQuestions.mockResolvedValue(withPicture());
    renderPage();
    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    fireEvent.load(await screen.findByAltText("flag"));
    expect(screen.getByRole("button", { name: "Skip question" })).toBeInTheDocument();

    await answer(true);
    expect(screen.queryByRole("button", { name: "Skip question" })).not.toBeInTheDocument();
  });

  it("allows a loaded picture to be skipped and gives neutral starter results (AC 3.21.10)", async () => {
    getQuestions.mockResolvedValue(withPicture());
    renderPage();
    await screen.findByText("Question 1 of 5");
    fireEvent.load(await screen.findByAltText("flag"));
    expect(await screen.findByRole("button", { name: /Right 1/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Skip question" }));

    for (let question = 2; question <= 5; question += 1) {
      const picture = screen.queryByAltText("flag");
      if (picture) fireEvent.load(picture);
      await answer(true);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    expect(await screen.findByText("You got 4 of 4.")).toBeInTheDocument();
    expect(screen.getByText("1 question skipped. Not scored.")).toBeInTheDocument();
  });

  async function playRun(missQuestion: number | null) {
    await screen.findByText("Question 1 of 5");
    for (let question = 1; question <= 5; question += 1) {
      await answer(question !== missQuestion);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    await screen.findByRole("heading", { name: "Quiz complete" });
  }

  it("guest misses join the browser review list (AC 3.14.14)", async () => {
    renderPage();
    await playRun(2);
    expect(readLocalReviewList()).toHaveLength(1);
  });

  it("a clean guest run adds nothing to the browser review list", async () => {
    renderPage();
    await playRun(null);
    expect(readLocalReviewList()).toEqual([]);
  });

  it("signed in: misses do not use the browser review list", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    renderPage();
    await playRun(2);
    expect(readLocalReviewList()).toEqual([]);
  });

  it("a sign-in during the run does not write the guest list", async () => {
    const view = renderPage();
    await screen.findByText("Question 1 of 5");
    await answer(false);
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    view.rerenderPage();
    await playRun(2);
    expect(readLocalReviewList()).toEqual([]);
  });

  describe("quiz streak (#1111)", () => {
    function dayOffset(days: number): string {
      return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    }

    it("AC2 a guest's first completion of the day writes the ledger once; a second run adds no day", async () => {
      renderPage();
      await finishRun();
      expect(readDailyCompletions()).toEqual([{ date: utcToday(), correct: 5, total: 5 }]);

      fireEvent.click(screen.getByRole("button", { name: /Another random five/ }));
      await finishRun();
      expect(readDailyCompletions()).toHaveLength(1);
      expect(starterApi.complete).not.toHaveBeenCalled();
    });

    it("AC7 results say how the streak is earned and tell a guest it is saved in this browser only", async () => {
      renderPage();
      await finishRun();

      const status = screen.getByTestId("starter-streak-status");
      expect(status).toHaveTextContent("Finish a 5-question quiz each day to keep your streak.");
      expect(status).toHaveTextContent("Your streak is saved in this browser only.");
      expect(screen.getByRole("button", { name: "1-day streak" })).toBeInTheDocument();
    });

    it("AC7 a signed-in player is not told the streak is browser-only", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      renderPage();
      await finishRun();

      expect(screen.getByTestId("starter-streak-status")).toHaveTextContent("Finish a 5-question quiz each day");
      expect(screen.getByTestId("starter-streak-status")).not.toHaveTextContent("this browser only");
    });

    it("AC9 a signed-in completion posts to the account and also writes the local ledger", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      renderPage();
      await finishRun();

      await waitFor(() =>
        expect(starterApi.complete).toHaveBeenCalledWith({ date: utcToday(), correct: 5, total: 5, skipped: 0 }),
      );
      expect(readDailyCompletions().map((entry) => entry.date)).toEqual([utcToday()]);
    });

    it("a signed-in completion marks the day for this account, and a successful save clears the marker", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      renderPage();
      await finishRun();

      await waitFor(() => expect(starterApi.complete).toHaveBeenCalled());
      await waitFor(() => expect(hasPendingDailyCompletion("user-1", utcToday())).toBe(false));
      expect(readDailyCompletions().map((entry) => entry.date)).toEqual([utcToday()]);
    });

    it("a failed save keeps the account's marker so today still shows", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      vi.mocked(starterApi.complete).mockRejectedValue({ response: { status: 404 } });
      renderPage();
      await finishRun();

      await waitFor(() => expect(starterApi.complete).toHaveBeenCalledTimes(1));
      expect(hasPendingDailyCompletion("user-1", utcToday())).toBe(true);
      expect(hasPendingDailyCompletion("user-2", utcToday())).toBe(false);
    });

    it("a guest completion writes no account marker", async () => {
      renderPage();
      await finishRun();
      expect(window.localStorage.getItem("quizymode.daily.pending.v1")).toBeNull();
    });

    it("AC5 a failed save retries, and today still shows on this browser", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
        vi.mocked(starterApi.complete).mockRejectedValueOnce(new Error("down")).mockResolvedValue({ created: true, streak: 1 });
        renderPage();
        await finishRun();

        expect(screen.getByRole("button", { name: "1-day streak" })).toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1100);
        });
        expect(starterApi.complete).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("AC4 a run that finishes after 00:00 UTC counts for the new day", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-14T23:59:50Z") });
      try {
        renderPage();
        await screen.findByText("Question 1 of 5");
        vi.setSystemTime(new Date("2026-12-15T00:00:10Z"));
        for (let question = 1; question <= 5; question += 1) {
          await answer(true);
          fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
        }
        await screen.findByRole("heading", { name: "Quiz complete" });

        expect(readDailyCompletions().map((entry) => entry.date)).toEqual(["2026-12-15"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("AC8 a milestone shows once on the results screen and never again", async () => {
      recordLocalDailyCompletion({ date: dayOffset(-1), correct: 3, total: 5 });
      recordLocalDailyCompletion({ date: dayOffset(-2), correct: 3, total: 5 });
      renderPage();
      await finishRun();

      expect(screen.getByText(/3-day streak milestone/)).toBeInTheDocument();
      expect(JSON.parse(window.localStorage.getItem(SHOWN_MILESTONES_STORAGE_KEY) ?? "[]")).toEqual([3]);

      fireEvent.click(screen.getByRole("button", { name: /Another random five/ }));
      await finishRun();
      expect(screen.queryByText(/3-day streak milestone/)).not.toBeInTheDocument();
    });

    it("AC18.3.15 today stays counted until the server confirms it: no drop to the previous streak, the milestone stays", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      let confirm: (value: { streak: number; completedToday: boolean }) => void = () => undefined;
      vi.mocked(starterApi.getStreak)
        .mockResolvedValueOnce({ streak: 2, completedToday: false })
        .mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }));
      let saved: (value: { created: boolean; streak: number }) => void = () => undefined;
      vi.mocked(starterApi.complete).mockImplementationOnce(() => new Promise((resolve) => { saved = resolve; }));
      renderPage();
      await finishRun();

      await waitFor(() => expect(starterApi.getStreak).toHaveBeenCalledTimes(1));
      await act(async () => {
        saved({ created: true, streak: 3 });
      });
      await waitFor(() => expect(starterApi.getStreak).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(window.localStorage.getItem("quizymode.daily.pending.v1")).not.toBeNull());
      expect(screen.getByText(/3-day streak milestone/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "3-day streak" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "2-day streak" })).not.toBeInTheDocument();

      await act(async () => {
        confirm({ streak: 3, completedToday: true });
      });
      expect(hasPendingDailyCompletion("user-1", utcToday())).toBe(false);
      expect(screen.getByText(/3-day streak milestone/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "3-day streak" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "2-day streak" })).not.toBeInTheDocument();
    });

    it("AC18.3.15 a failed post-save streak refetch keeps the marker, the 3-day badge and the milestone", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      vi.mocked(starterApi.getStreak)
        .mockResolvedValueOnce({ streak: 2, completedToday: false })
        .mockRejectedValueOnce(new Error("network"));
      let saved: (value: { created: boolean; streak: number }) => void = () => undefined;
      vi.mocked(starterApi.complete).mockImplementationOnce(() => new Promise((resolve) => { saved = resolve; }));
      renderPage();
      await finishRun();

      await waitFor(() => expect(starterApi.getStreak).toHaveBeenCalledTimes(1));
      await act(async () => {
        saved({ created: true, streak: 3 });
      });
      await waitFor(() => expect(starterApi.getStreak).toHaveBeenCalledTimes(2));
      await act(async () => {
        await Promise.resolve();
      });
      expect(hasPendingDailyCompletion("user-1", utcToday())).toBe(true);
      expect(screen.getByText(/3-day streak milestone/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "3-day streak" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "2-day streak" })).not.toBeInTheDocument();
    });

    it("AC12 a 404 from the account route leaves the guest-style ledger streak on screen without an error", async () => {
      auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
      vi.mocked(starterApi.complete).mockRejectedValue({ response: { status: 404 } });
      renderPage();
      await finishRun();

      expect(await screen.findByRole("button", { name: "1-day streak" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(starterApi.complete).toHaveBeenCalledTimes(1);
    });
  });
});
