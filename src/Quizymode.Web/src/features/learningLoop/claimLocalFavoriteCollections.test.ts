import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError, type AxiosResponse } from "axios";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { collectionsApi } from "@/api/collections";
import { favoriteCollectionsApi } from "@/api/learningLoop";
import { claimLocalFavoriteCollections } from "./claimLocalFavoriteCollections";
import { readLocalFavoriteCollections, writeLocalFavoriteCollections } from "./localLearningState";

vi.mock("@/api/learningLoop", () => ({ favoriteCollectionsApi: { get: vi.fn(), replace: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { getById: vi.fn() } }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const httpError = (status: number) =>
  new AxiosError("failed", "ERR", undefined, undefined, { status, data: {} } as AxiosResponse);

describe("claimLocalFavoriteCollections (#1017)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    vi.mocked(collectionsApi.getById).mockResolvedValue({} as Awaited<ReturnType<typeof collectionsApi.getById>>);
  });

  it("does nothing without local favorites", async () => {
    expect(await claimLocalFavoriteCollections()).toBe(false);
    expect(favoriteCollectionsApi.get).not.toHaveBeenCalled();
  });

  it("puts the account's order first, appends new visible local ids in one replace call and clears the local copy", async () => {
    writeLocalFavoriteCollections([id(3), id(1), id(4)]);
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([id(1), id(2)]);
    vi.mocked(collectionsApi.getById).mockImplementation(async (collectionId: string) => {
      if (collectionId === id(4)) throw httpError(404);
      return {} as Awaited<ReturnType<typeof collectionsApi.getById>>;
    });
    vi.mocked(favoriteCollectionsApi.replace).mockImplementation(async (ids) => ids);
    const onMerged = vi.fn();

    expect(await claimLocalFavoriteCollections(onMerged)).toBe(true);
    expect(favoriteCollectionsApi.replace).toHaveBeenCalledTimes(1);
    expect(favoriteCollectionsApi.replace).toHaveBeenCalledWith([id(1), id(2), id(3)]);
    expect(onMerged).toHaveBeenCalledWith([id(1), id(2), id(3)]);
    expect(readLocalFavoriteCollections()).toEqual([]);
  });

  it("caps the merged list at 10", async () => {
    writeLocalFavoriteCollections([id(20), id(21), id(22)]);
    const nine = Array.from({ length: 9 }, (_, index) => id(index + 1));
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue(nine);
    vi.mocked(favoriteCollectionsApi.replace).mockImplementation(async (ids) => ids);

    expect(await claimLocalFavoriteCollections()).toBe(true);
    expect(favoriteCollectionsApi.replace).toHaveBeenCalledWith([...nine, id(20)]);
    expect(readLocalFavoriteCollections()).toEqual([]);
  });

  it("skips the replace call when nothing new is added and still clears the local copy", async () => {
    writeLocalFavoriteCollections([id(1)]);
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([id(1)]);

    expect(await claimLocalFavoriteCollections()).toBe(true);
    expect(favoriteCollectionsApi.replace).not.toHaveBeenCalled();
    expect(readLocalFavoriteCollections()).toEqual([]);
  });

  it("keeps the local copy when the account list cannot be read", async () => {
    writeLocalFavoriteCollections([id(1)]);
    vi.mocked(favoriteCollectionsApi.get).mockRejectedValue(new Error("offline"));

    expect(await claimLocalFavoriteCollections()).toBe(false);
    expect(readLocalFavoriteCollections()).toEqual([id(1)]);
  });

  it("keeps the local copy when the server rejects the replace", async () => {
    writeLocalFavoriteCollections([id(1)]);
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([]);
    vi.mocked(favoriteCollectionsApi.replace).mockRejectedValue(httpError(400));
    const onMerged = vi.fn();

    expect(await claimLocalFavoriteCollections(onMerged)).toBe(false);
    expect(onMerged).not.toHaveBeenCalled();
    expect(readLocalFavoriteCollections()).toEqual([id(1)]);
  });

  it("keeps the local copy when a visibility check fails for a reason other than 403 or 404", async () => {
    writeLocalFavoriteCollections([id(1)]);
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([]);
    vi.mocked(collectionsApi.getById).mockRejectedValue(httpError(503));

    expect(await claimLocalFavoriteCollections()).toBe(false);
    expect(favoriteCollectionsApi.replace).not.toHaveBeenCalled();
    expect(readLocalFavoriteCollections()).toEqual([id(1)]);
  });
});
