import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, type AxiosResponse } from "axios";
import type { ReactNode } from "react";
import { collectionsApi } from "@/api/collections";
import { favoriteCollectionsApi } from "@/api/learningLoop";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import {
  FAVORITE_COLLECTIONS_STORAGE_KEY,
  readLocalFavoriteCollections,
  writeLocalFavoriteCollections,
} from "@/features/learningLoop/localLearningState";
import { FAVORITE_COLLECTIONS_QUERY_KEY, useFavoriteCollections } from "./useFavoriteCollections";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("@/api/learningLoop", () => ({ favoriteCollectionsApi: { get: vi.fn(), replace: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { getById: vi.fn() } }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const httpError = (status: number) =>
  new AxiosError("failed", "ERR", undefined, undefined, { status, data: {} } as AxiosResponse);

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => useFavoriteCollections(), { wrapper }) };
}

describe("useFavoriteCollections (#1017)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    vi.mocked(collectionsApi.getById).mockResolvedValue({} as Awaited<ReturnType<typeof collectionsApi.getById>>);
  });

  it("guest: adds and removes a favorite in browser storage without calling the account API", async () => {
    const { result } = setup();
    expect(result.current.status).toBe("ready");
    expect(result.current.isGuest).toBe(true);

    let outcome: string | undefined;
    await act(async () => { outcome = await result.current.toggle(id(1).toUpperCase()); });
    expect(outcome).toBe("added");
    expect(readLocalFavoriteCollections()).toEqual([id(1)]);
    expect(JSON.parse(window.localStorage.getItem(FAVORITE_COLLECTIONS_STORAGE_KEY)!)).toEqual({ version: 1, collectionIds: [id(1)] });
    await waitFor(() => expect(result.current.isFavorite(id(1))).toBe(true));

    await act(async () => { outcome = await result.current.toggle(id(1)); });
    expect(outcome).toBe("removed");
    expect(readLocalFavoriteCollections()).toEqual([]);
    await waitFor(() => expect(result.current.isFavorite(id(1))).toBe(false));
    expect(favoriteCollectionsApi.replace).not.toHaveBeenCalled();
    expect(favoriteCollectionsApi.get).not.toHaveBeenCalled();
  });

  it("guest: stops at 10 favorites and reports the limit without saving", async () => {
    const ten = Array.from({ length: 10 }, (_, index) => id(index + 1));
    writeLocalFavoriteCollections(ten);
    const { result } = setup();

    let outcome: string | undefined;
    await act(async () => { outcome = await result.current.toggle(id(11)); });
    expect(outcome).toBe("limit");
    expect(readLocalFavoriteCollections()).toEqual(ten);
  });

  it("guest: prunes ids whose collection returns 404 and keeps ids that fail for other reasons", async () => {
    writeLocalFavoriteCollections([id(1), id(2), id(3)]);
    vi.mocked(collectionsApi.getById).mockImplementation(async (collectionId: string) => {
      if (collectionId === id(2)) throw httpError(404);
      if (collectionId === id(3)) throw httpError(500);
      return {} as Awaited<ReturnType<typeof collectionsApi.getById>>;
    });
    const { result } = setup();

    await waitFor(() => expect(readLocalFavoriteCollections()).toEqual([id(1), id(3)]));
    await waitFor(() => expect(result.current.favoriteIds).toEqual([id(1), id(3)]));
  });

  it("signed in: loads the account list and a toggle replaces it through the API and the cache", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([id(1)]);
    vi.mocked(favoriteCollectionsApi.replace).mockResolvedValue([id(1), id(2)]);
    const { result, client } = setup();
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => { await result.current.toggle(id(2)); });
    expect(favoriteCollectionsApi.replace).toHaveBeenCalledWith([id(1), id(2)]);
    expect(client.getQueryData(FAVORITE_COLLECTIONS_QUERY_KEY("u1"))).toEqual([id(1), id(2)]);
    expect(readLocalFavoriteCollections()).toEqual([]);
    expect(collectionsApi.getById).not.toHaveBeenCalled();
  });

  it("signed in: a failed save rejects and keeps the previous list", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([id(1)]);
    vi.mocked(favoriteCollectionsApi.replace).mockRejectedValue(httpError(400));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => { await expect(result.current.toggle(id(1))).rejects.toBeInstanceOf(AxiosError); });
    expect(result.current.favoriteIds).toEqual([id(1)]);
  });
});
