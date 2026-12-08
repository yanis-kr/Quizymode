import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { gamesApi } from "@/api/games";
import { collectionsApi } from "@/api/collections";
import { categoriesApi } from "@/api/categories";
import { interestsApi } from "@/api/learningLoop";
import { writeLocalInterests } from "@/features/learningLoop/localLearningState";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import type { ItemResponse } from "@/types/api";
import { useGameRoster } from "./useGameRoster";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("@/api/games", () => ({ gamesApi: { getRoster: vi.fn(), getStartupQuestions: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { getItems: vi.fn(), getById: vi.fn() } }));
vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/learningLoop", () => ({
  interestsApi: { get: vi.fn(), replace: vi.fn() },
  favoriteCollectionsApi: { get: vi.fn(async () => []), replace: vi.fn() },
}));

const STARTUP_ID = "33333333-3333-4333-8333-333333333333";
const GAME_PATHS = ["/games", "/games/match-race", "/games/swipe-blitz", "/games/survival", "/games/bucket-drop", "/games/sort-it"];

function makeItem(n: number): ItemResponse {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    category: "science",
    isPrivate: false,
    question: `Question ${n}?`,
    correctAnswer: `right-${n}`,
    incorrectAnswers: [`wrong-${n}`],
    explanation: "",
    createdAt: "2026-03-22T00:00:00Z",
    keywords: [],
    collections: [],
  };
}
const makeItems = (count: number): ItemResponse[] => Array.from({ length: count }, (_, index) => makeItem(index + 1));

function setup(path = "/games") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    {["match-race", "swipe-blitz", "survival", "bucket-drop", "sort-it"].map((game) => <Route key={game} path={`/games/${game}`} element={children} />)}
    <Route path="/games/:category?" element={children} />
  </Routes></MemoryRouter></QueryClientProvider>;
  return renderHook(() => useGameRoster(), { wrapper });
}

const startup = (count: number) => ({ collectionId: STARTUP_ID, name: "Fun Facts", items: makeItems(count) });

describe("games startup collection (#1013, #1044)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    vi.mocked(gamesApi.getRoster).mockResolvedValue({ items: makeItems(5), scopes: [] });
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startup(4));
    vi.mocked(categoriesApi.getAll).mockResolvedValue({ categories: [{ category: "science" }] } as never);
    vi.mocked(interestsApi.get).mockResolvedValue([]);
  });

  it.each(GAME_PATHS)("plays the startup collection on %s with no /games/roster call", async (path) => {
    const current = setup(path);
    await waitFor(() => expect(current.result.current.scope).toEqual({ kind: "startup", collectionId: STARTUP_ID, collectionName: "Fun Facts", search: "" }));
    expect(gamesApi.getStartupQuestions).toHaveBeenCalledWith({ mode: "game" });
    expect(collectionsApi.getItems).not.toHaveBeenCalled();
    expect(current.result.current.pool).toHaveLength(4);
    expect(current.result.current.isPending).toBe(false);
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
  });

  it("gives a signed-in account with no topics the same startup collection", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    const current = setup();
    await waitFor(() => expect(current.result.current.scope).toMatchObject({ kind: "startup", collectionId: STARTUP_ID }));
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
  });

  it.each([
    ["saved topics", "/games", ["history"], ["history"]],
    ["?all=1", "/games?all=1", [], []],
    ["an explicit scope", "/games/science", [], ["science"]],
  ])("ignores the startup collection with %s", async (_label, path, saved, expected) => {
    writeLocalInterests(saved);
    setup(path);
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith(expected, 200));
    expect(gamesApi.getStartupQuestions).not.toHaveBeenCalled();
    expect(collectionsApi.getItems).not.toHaveBeenCalled();
  });

  it.each([
    ["no startup collection is set", () => vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue({ collectionId: null, name: null, items: [] })],
    ["the startup request fails", () => vi.mocked(gamesApi.getStartupQuestions).mockRejectedValue(new Error("down"))],
    ["the collection has too few playable items", () => vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue(startup(2))],
  ])("falls back to the all-topics roster when %s", async (_label, arrange) => {
    arrange();
    const current = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith([], 200));
    expect(current.result.current.scope).toEqual({ kind: "global", filterKeywords: [], search: "" });
    await waitFor(() => expect(current.result.current.isPending).toBe(false));
    expect(current.result.current.error).toBeNull();
    expect(current.result.current.topicPrompt).toBeNull();
  });

  it("runs no roster request while the startup request is pending", async () => {
    let resolve!: (value: { collectionId: string | null; name: string | null; items: ItemResponse[] }) => void;
    vi.mocked(gamesApi.getStartupQuestions).mockReturnValue(new Promise((resolvePromise) => { resolve = resolvePromise; }));
    const current = setup();
    await waitFor(() => expect(gamesApi.getStartupQuestions).toHaveBeenCalled());
    expect(current.result.current.isPending).toBe(true);
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
    await act(async () => { resolve({ collectionId: null, name: null, items: [] }); });
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith([], 200));
  });

  it("locks the startup resolution for the visit and uses saved topics on the next one", async () => {
    const current = setup();
    await waitFor(() => expect(current.result.current.scope).toMatchObject({ kind: "startup" }));
    act(() => { writeLocalInterests(["languages/german"]); });
    expect(current.result.current.scope).toMatchObject({ kind: "startup", collectionId: STARTUP_ID });
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
    current.unmount();
    vi.mocked(gamesApi.getStartupQuestions).mockClear();
    const next = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenLastCalledWith(["languages/german"], 200));
    expect(next.result.current.scope).toMatchObject({ kind: "topics", topics: ["languages/german"] });
    expect(gamesApi.getStartupQuestions).not.toHaveBeenCalled();
  });
});
