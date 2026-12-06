import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, type AxiosResponse } from "axios";
import { collectionsApi } from "@/api/collections";
import { favoriteCollectionsApi } from "@/api/learningLoop";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { readLocalFavoriteCollections, writeLocalFavoriteCollections } from "@/features/learningLoop/localLearningState";
import { FavoriteCollectionButton } from "./FavoriteCollectionButton";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("@/api/learningLoop", () => ({ favoriteCollectionsApi: { get: vi.fn(), replace: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { getById: vi.fn() } }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function renderButton(collectionId = id(1)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FavoriteCollectionButton collectionId={collectionId} />
    </QueryClientProvider>,
  );
}

describe("FavoriteCollectionButton (#1017)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
    vi.mocked(collectionsApi.getById).mockResolvedValue({} as Awaited<ReturnType<typeof collectionsApi.getById>>);
  });
  afterEach(() => cleanup());

  it("switches between Add to favorites and Remove from favorites and announces each result", async () => {
    renderButton();
    const add = screen.getByRole("button", { name: "Add to favorites" });
    expect(add.className).toContain("min-h-[44px]");
    fireEvent.click(add);

    const remove = await screen.findByRole("button", { name: "Remove from favorites" });
    expect(screen.getByRole("status")).toHaveTextContent("Added to favorites.");
    expect(readLocalFavoriteCollections()).toEqual([id(1)]);

    fireEvent.click(remove);
    await screen.findByRole("button", { name: "Add to favorites" });
    expect(screen.getByRole("status")).toHaveTextContent("Removed from favorites.");
    expect(readLocalFavoriteCollections()).toEqual([]);
  });

  it("at 10 favorites shows the limit message and saves nothing", async () => {
    const ten = Array.from({ length: 10 }, (_, index) => id(index + 2));
    writeLocalFavoriteCollections(ten);
    renderButton(id(1));
    fireEvent.click(screen.getByRole("button", { name: "Add to favorites" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You can save up to 10 favorite collections.");
    expect(screen.getByRole("button", { name: "Add to favorites" })).toBeInTheDocument();
    expect(readLocalFavoriteCollections()).toEqual(ten);
  });

  it("signed in: a failed save keeps the previous state and shows an alert", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    vi.mocked(favoriteCollectionsApi.get).mockResolvedValue([id(1)]);
    vi.mocked(favoriteCollectionsApi.replace).mockRejectedValue(
      new AxiosError("failed", "ERR", undefined, undefined, { status: 500, data: {} } as AxiosResponse),
    );
    renderButton(id(1));

    const remove = await screen.findByRole("button", { name: "Remove from favorites" });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove this collection from favorites.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove from favorites" })).toBeEnabled());
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});
