import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { gamesApi } from "@/api/games";
import { collectionsApi } from "@/api/collections";
import { categoriesApi } from "@/api/categories";
import { favoriteCollectionsApi, interestsApi } from "@/api/learningLoop";
import { writeLocalFavoriteCollections, writeLocalInterests } from "@/features/learningLoop/localLearningState";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { useGameRoster } from "./useGameRoster";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("@/api/games", () => ({ gamesApi: { getRoster: vi.fn(), getStartupQuestions: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { getItems: vi.fn(), getById: vi.fn() } }));
vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/learningLoop", () => ({
  interestsApi: { get: vi.fn(), replace: vi.fn() },
  favoriteCollectionsApi: { get: vi.fn(), replace: vi.fn() },
}));

const FAVORITE = "77777777-7777-4777-8777-777777777777";
const OTHER = "88888888-8888-4888-8888-888888888888";

function setup(path = "/games") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    {["match-race", "swipe-blitz", "survival", "bucket-drop", "sort-it"].map((game) => <Route key={game} path={`/games/${game}`} element={children} />)}
    <Route path="/games/:category?" element={children} />
  </Routes></MemoryRouter></QueryClientProvider>;
  return renderHook(() => useGameRoster(), { wrapper });
}

describe("game roster with favorite collections (#1018)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    vi.mocked(gamesApi.getRoster).mockResolvedValue({ items: [], scopes: [] });
    vi.mocked(gamesApi.getStartupQuestions).mockResolvedValue({ collectionId: "33333333-3333-4333-8333-333333333333", name: "Starter", items: [] });
    vi.mocked(collectionsApi.getById).mockResolvedValue({ id: FAVORITE, name: "Capitals" } as never);
    vi.mocked(collectionsApi.getItems).mockResolvedValue({ items: [] } as never);
    vi.mocked(categoriesApi.getAll).mockResolvedValue({ categories: [{ category: "science" }] } as never);
    vi.mocked(interestsApi.get).mockResolvedValue([]);
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([]);
  });

  it("passes saved topics and favorite collections to one roster request", async () => {
    writeLocalInterests(["science", "history"]);
    writeLocalFavoriteCollections([FAVORITE]);
    const current = setup("/games/survival");
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith(["science", "history"], 200, [FAVORITE]));
    expect(gamesApi.getRoster).toHaveBeenCalledTimes(1);
    expect(current.result.current.scope).toEqual({ kind: "favorites", topics: ["science", "history"], collectionIds: [FAVORITE], search: "" });
  });

  it("plays only a favorite collection as My favorites, never the startup collection", async () => {
    writeLocalFavoriteCollections([FAVORITE]);
    const current = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith([], 200, [FAVORITE]));
    expect(gamesApi.getStartupQuestions).not.toHaveBeenCalled();
    expect(collectionsApi.getItems).not.toHaveBeenCalled();
    expect(current.result.current.scope).toMatchObject({ kind: "favorites", topics: [], collectionIds: [FAVORITE] });
  });

  it("?all=1 and an explicit scope ignore favorite collections", async () => {
    writeLocalInterests(["history"]);
    writeLocalFavoriteCollections([FAVORITE]);
    const all = setup("/games?all=1");
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith([], 200));
    expect(all.result.current.scope).toMatchObject({ kind: "global" });
    all.unmount();
    setup("/games/science");
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenLastCalledWith(["science"], 200));
  });

  it("waits for the account's favorite collections before requesting a roster", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    vi.mocked(interestsApi.get).mockResolvedValue(["science"]);
    let resolve!: (value: string[]) => void;
    vi.mocked(favoriteCollectionsApi.get).mockReturnValue(new Promise((resolvePromise) => { resolve = resolvePromise; }));
    const current = setup();
    await waitFor(() => expect(favoriteCollectionsApi.get).toHaveBeenCalled());
    await waitFor(() => expect(interestsApi.get).toHaveBeenCalled());
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
    expect(current.result.current.isPending).toBe(true);
    await act(async () => { resolve([FAVORITE.toUpperCase()]); });
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith(["science"], 200, [FAVORITE]));
    expect(gamesApi.getRoster).toHaveBeenCalledTimes(1);
  });

  it("shows the topics prompt, not a broader roster, when the account's favorites fail to load", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "user-1" };
    vi.mocked(favoriteCollectionsApi.get).mockRejectedValue(new Error("down"));
    const current = setup();
    await waitFor(() => expect(current.result.current.topicPrompt).not.toBeNull());
    expect(gamesApi.getRoster).not.toHaveBeenCalled();
  });

  it("keeps the page's roster when a favorite is added mid-page and uses it on the next visit", async () => {
    writeLocalInterests(["science"]);
    const current = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith(["science"], 200));
    act(() => { writeLocalFavoriteCollections([FAVORITE]); });
    expect(current.result.current.scope).toMatchObject({ kind: "topics", topics: ["science"] });
    expect(gamesApi.getRoster).toHaveBeenCalledTimes(1);
    current.unmount();
    setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenLastCalledWith(["science"], 200, [FAVORITE]));
  });

  it("returns to topics only once the favorite collection is removed", async () => {
    writeLocalInterests(["science"]);
    writeLocalFavoriteCollections([FAVORITE, OTHER]);
    const first = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenCalledWith(["science"], 200, [FAVORITE, OTHER]));
    first.unmount();
    writeLocalFavoriteCollections([]);
    const next = setup();
    await waitFor(() => expect(gamesApi.getRoster).toHaveBeenLastCalledWith(["science"], 200));
    expect(next.result.current.scope).toMatchObject({ kind: "topics", topics: ["science"] });
  });
});
