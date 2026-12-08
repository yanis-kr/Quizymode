import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { starterApi } from "@/api/starter";
import { gamesApi } from "@/api/games";
import { recordAuthenticatedCompletion } from "@/features/studySessions/recordStudySession";
import { trackEventOnce } from "@/features/analytics/analyticsEvents";
import {
  readGuestHistory,
  resetGuestHistoryMemoryForTests,
} from "@/features/guestHistory/guestHistoryStorage";
import { readLocalReviewList } from "@/features/learningLoop/localReviewList";
import StarterQuizPage from "./StarterQuizPage";
import { readStarterSeen } from "./starterSeen";
import { STARTER_RUN_STORAGE_KEY as STORAGE_KEY } from "./starterRunStorage";
import { fullPool, guid, poolEntry } from "./starterTestUtils";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
// Starter flag pictures use placeholder keys; resolve them so the picture loads in the Skip test.
vi.mock("@/media/curatedImages", () => ({ resolveCuratedImage: () => "/assets/m/flag.webp" }));
vi.mock("@/api/starter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/starter")>()),
  starterApi: { getPool: vi.fn() },
}));
vi.mock("@/api/games", () => ({ gamesApi: { getStartupQuestions: vi.fn() } }));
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

// The picture gate would block answering until a real image loads; the pool here has no pictures.
const pool = fullPool(3).map((entry) => ({ ...entry, item: { ...entry.item, questionImage: null } }));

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

const NO_STARTUP = { collectionId: null, name: null, items: [] };

/** Five questions as GET /games/startup/questions returns them; `picture` puts a flag first. */
function startupResponse(from = 1, picture = false) {
  const items = [0, 1, 2, 3, 4].map(
    (n) =>
      poolEntry("space", from + n, {
        question: `Collection ${from + n}`,
        questionImage: picture && n === 0 ? { key: "k", altText: "flag" } : undefined,
      }).item,
  );
  return { collectionId: "c1", name: "Starter", items };
}

/** The world named in the shown question; the fallback run's order is random (#1044). */
async function shownWorld() {
  const text = (await screen.findByText(/^Question [a-z]+ \d+$/)).textContent ?? "";
  return text.split(" ")[1];
}

/** Startup questions with a flag first, so the end cards have a known order. */
function flagsFirstResponse() {
  const items = ["flags", "space", "animals", "food", "time"].map((world, n) => {
    const category = world === "flags" ? "geography" : world === "time" ? "history" : "trivia";
    const keyword = { space: "astronomy", food: "food-drink" }[world] ?? world;
    return poolEntry(world, n + 1, { category, keywords: [{ id: guid(900 + n), name: keyword, isPrivate: false }] }).item;
  });
  return { collectionId: "c1", name: "Starter", items };
}

describe("StarterQuizPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    window.sessionStorage.clear();
    resetGuestHistoryMemoryForTests();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    vi.mocked(starterApi.getPool).mockResolvedValue({ version: "v1", items: pool });
    // No startup collection by default, so the starter-pool fallback is exercised.
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(NO_STARTUP);
  });

  it("AC 3.0.2 plays the five startup questions in the server's order without loading the starter pool", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startupResponse());
    renderPage();
    expect(await screen.findByText("Collection 1")).toBeInTheDocument();
    await finishRun();

    expect([...readStarterSeen()].sort()).toEqual([1, 2, 3, 4, 5].map(guid));
    expect(starterApi.getPool).not.toHaveBeenCalled();
  });

  it("sends the seen ids with the request", async () => {
    window.localStorage.setItem("quizymode.starter.v1", JSON.stringify({ version: 1, seen: [guid(7), guid(8)] }));
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startupResponse());
    renderPage();
    await screen.findByText("Question 1 of 5");

    expect(gamesApi.getStartupQuestions).toHaveBeenCalledWith({ seen: [guid(7), guid(8)] });
  });

  it("uses the starter pool when the startup request fails", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockRejectedValue(new Error("down"));
    renderPage();

    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect(starterApi.getPool).toHaveBeenCalled();
  });

  it("restores the startup questions after a reload without asking the server again (AC 3.0.32)", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startupResponse());
    const first = renderPage();
    await screen.findByText("Collection 1");
    first.unmount();
    vi.mocked(gamesApi.getStartupQuestions).mockClear();

    renderPage();
    expect(await screen.findByText("Collection 1")).toBeInTheDocument();
    expect(gamesApi.getStartupQuestions).not.toHaveBeenCalled();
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
    const world = await shownWorld();
    await answer(true);

    const card = await screen.findByTestId("answer-feedback-card");
    expect(card).toHaveTextContent("Correct!");
    expect(card).toHaveTextContent(`Answer: Right ${world}`);
    expect(card).toHaveTextContent("Did you know?");
    expect(card).toHaveTextContent(`Wow ${world}`);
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
    const world = await shownWorld();
    await answer(false);

    const card = await screen.findByTestId("answer-feedback-card");
    expect(card).toHaveTextContent("Not quite.");
    expect(card).toHaveTextContent(`You picked: Wrong ${world}`);
    fireEvent.click(card);

    expect(await screen.findByText("Question 2 of 5")).toBeInTheDocument();
  });

  it("marks each question as seen when it is shown, not before", async () => {
    renderPage();
    await screen.findByText("Question 1 of 5");

    expect(readStarterSeen()).toHaveLength(1);
    await answer(true);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("Question 2 of 5");
    expect(readStarterSeen()).toHaveLength(2);
  });

  it("finishes with a one-line score, three explore cards, and records a source-less guest run", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(flagsFirstResponse());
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
      "/quiz/geography?nav=flags%2Ccountries&keywords=flags%2Ccountries&size=10",
    );
    expect(screen.getByRole("link", { name: "Explore all topics" })).toHaveAttribute("href", "/categories");
    expect(screen.getByRole("button", { name: "Another random five" })).toBeInTheDocument();
    expect(screen.queryByText(/% correct/)).not.toBeInTheDocument();

    const history = readGuestHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ correct: 4, total: 5, source: null });
    expect(history[0]?.missedItemIds).toHaveLength(1);
  });

  it("sends starter_next_clicked once for the explore card that is tapped", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(flagsFirstResponse());
    renderPage();
    await finishRun();

    fireEvent.click(screen.getByRole("link", { name: /Guess 10 more flags/ }));

    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "starter_next_clicked", position: 1, contextType: "home", contextId: "next:flags" }),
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

  it("Another random five starts a new run with different questions and reports position 4", async () => {
    renderPage();
    const firstQuestions: string[] = [];
    for (let question = 1; question <= 5; question += 1) {
      firstQuestions.push((await screen.findByText(/^Question (flags|genai|space|animals|food|time|body|places) \d+$/)).textContent ?? "");
      await answer(true);
      fireEvent.click(await screen.findByRole("button", { name: question === 5 ? "See my score" : "Next" }));
    }
    await screen.findByRole("heading", { name: "Quiz complete" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Another random five" }));
    });

    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect(trackEventOnce).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: "starter_next_clicked", position: 4, contextType: "home", contextId: "starter" }),
    );
    const secondFirst = (await screen.findByText(/^Question (flags|genai|space|animals|food|time|body|places) \d+$/)).textContent;
    expect(secondFirst).not.toBe(firstQuestions[0]);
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
      expect.objectContaining({ correct: 5, total: 5, scope: { kind: "collection", collectionId: "starter" } }),
    );
    expect(readGuestHistory()).toHaveLength(0);
  });

  it("falls back to the legacy quick quiz when the request fails", async () => {
    vi.mocked(starterApi.getPool).mockRejectedValue(new Error("boom"));
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/quiz/collections/8f9b8c14-8d30-4d94-9b20-4c7bb7f7f511/fun+trivia+facts",
      ),
    );
  });

  it("falls back when the pool has fewer than five usable questions", async () => {
    vi.mocked(starterApi.getPool).mockResolvedValue({ version: "v1", items: pool.slice(0, 4) });
    renderPage();

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/quiz/collections/"));
  });

  it("skips unknown worlds when composing the run", async () => {
    const withUnknown = [{ ...pool[0]!, world: "mystery" }, ...pool];
    vi.mocked(starterApi.getPool).mockResolvedValue({ version: "v1", items: withUnknown });
    renderPage();

    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect(screen.queryByText(/mystery/)).not.toBeInTheDocument();
  });

  it("restores the same five questions after a reload in this tab (AC 3.0.32)", async () => {
    const first = renderPage();
    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    const firstQuestion = (await screen.findByText(/^Question (flags|genai|space|animals|food|time|body|places) \d+$/)).textContent;
    const firstIds = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "{}").entries;
    first.unmount();

    renderPage();
    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    expect((await screen.findByText(/^Question (flags|genai|space|animals|food|time|body|places) \d+$/)).textContent).toBe(firstQuestion);
    expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "{}").entries).toEqual(firstIds);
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
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startupResponse(1, true));
    renderPage();
    expect(await screen.findByText("Question 1 of 5")).toBeInTheDocument();
    fireEvent.load(await screen.findByAltText("flag"));
    expect(screen.getByRole("button", { name: "Skip question" })).toBeInTheDocument();

    await answer(true);
    expect(screen.queryByRole("button", { name: "Skip question" })).not.toBeInTheDocument();
  });

  it("allows a loaded picture to be skipped and gives neutral starter results (AC 3.21.10)", async () => {
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startupResponse(1, true));
    renderPage();
    await screen.findByText("Question 1 of 5");
    fireEvent.load(await screen.findByAltText("flag"));
    expect(await screen.findByRole("button", { name: /Right space/ })).toBeEnabled();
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
});
