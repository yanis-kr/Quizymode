import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import CollectionsPage from "./CollectionsPage";
import CollectionDetailPage from "./CollectionDetailPage";
import { adminStarterQuizApi, type StarterQuizAdmin } from "@/api/adminStarterQuiz";
import { collectionsApi } from "@/api/collections";

const mockUseAuth = vi.fn();
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => mockUseAuth() }));
vi.mock("@/hooks/useCurrentUserId", () => ({ useCurrentUserId: () => "owner" }));
vi.mock("@/hooks/useActiveCollection", () => ({
  useActiveCollection: () => ({ activeCollectionId: null, setActiveCollectionId: vi.fn() }),
}));
vi.mock("@/hooks/useListenAll", () => ({
  useListenAll: () => ({ listenState: "idle", handleButton: vi.fn(), isSupported: false }),
}));
vi.mock("@/components/SEO", () => ({ SEO: () => null }));
vi.mock("@/components/ItemListSection", () => ({ default: () => null }));
vi.mock("@/components/ScopeSecondaryBar", () => ({ ScopeSecondaryBar: () => null }));
vi.mock("../components/ShareCollectionButton", () => ({ ShareCollectionButton: () => null }));
vi.mock("../components/FavoriteCollectionButton", () => ({ FavoriteCollectionButton: () => null }));
vi.mock("@/api/adminStarterQuiz", () => ({ adminStarterQuizApi: { get: vi.fn() } }));
vi.mock("@/api/collections", () => ({
  collectionsApi: {
    getAll: vi.fn(),
    getById: vi.fn(),
    getItems: vi.fn(),
    getRating: vi.fn(),
    getBookmarkedBy: vi.fn(),
    listChildCollections: vi.fn(),
    listTopics: vi.fn(),
  },
}));

const summary = (id: string, name: string) => ({
  id,
  name,
  description: null,
  createdBy: "owner",
  createdAt: "2026-01-01T00:00:00Z",
  itemCount: 0,
  isPublic: false,
  isDiscoverable: false,
});

const quiz = {
  slots: [{ slot: 3, collectionId: "slot-set", collectionName: "Quotes", isOwnedByCaller: true, itemCount: 0, eligibleCount: 0, warnings: [] }],
  preview: null,
  failingSlot: 1,
} as StarterQuizAdmin;

function renderAt(path: string) {
  return render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/collections" element={<CollectionsPage />} />
            <Route path="/collections/:id" element={<CollectionDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

const asAdmin = (isAdmin: boolean) =>
  mockUseAuth.mockReturnValue({ isAuthenticated: true, isAdmin, isLoading: false, userId: "owner" });

describe("Starter quiz slot collections (#1083)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asAdmin(true);
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(quiz);
    vi.mocked(collectionsApi.getAll).mockResolvedValue({
      collections: [summary("slot-set", "Quotes"), summary("plain", "Plain set")],
    });
    vi.mocked(collectionsApi.getById).mockImplementation(async (id) => summary(id, id === "slot-set" ? "Quotes" : "Plain set"));
    vi.mocked(collectionsApi.getItems).mockResolvedValue({ items: [] });
    vi.mocked(collectionsApi.getRating).mockResolvedValue({ count: 0, averageStars: null, myStars: null } as never);
    vi.mocked(collectionsApi.getBookmarkedBy).mockResolvedValue({ bookmarkedBy: [] } as never);
    vi.mocked(collectionsApi.listChildCollections).mockResolvedValue({ children: [], hiddenCollectionCount: 0 });
    vi.mocked(collectionsApi.listTopics).mockResolvedValue([]);
  });

  it("badges only the slot collection in the owner's list, with delete and public access off", async () => {
    renderAt("/collections");

    expect(await screen.findByText("Starter Question 3")).toBeInTheDocument();
    expect(screen.getAllByText("Starter Question 3")).toHaveLength(1);
    const [slotDelete, plainDelete] = screen.getAllByRole("button", { name: "Delete collection" });
    expect(slotDelete).toBeDisabled();
    expect(plainDelete).toBeEnabled();
    expect(screen.getByText(/Delete and public access are off/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByTitle("Edit collection")[0]);
    expect(screen.getByLabelText(/anyone with the link can view/i)).toBeDisabled();
    expect(screen.getByLabelText(/list in discover/i)).toBeDisabled();
    expect(screen.getByText(/so it must stay private/)).toBeInTheDocument();
  });

  it("badges the collection page, links back and locks the visibility switches", async () => {
    renderAt("/collections/slot-set");

    expect(await screen.findByText("Starter Question 3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Starter Quiz" })).toHaveAttribute("href", "/admin/starter-quiz");
    expect(screen.getByRole("switch", { name: "Anyone with the link can view" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "List in Discover" })).toBeDisabled();
    expect(screen.getByText(/must stay private and cannot be deleted/)).toBeInTheDocument();
  });

  it("leaves other collections unchanged", async () => {
    renderAt("/collections/plain");

    expect(await screen.findByRole("switch", { name: "Anyone with the link can view" })).toBeEnabled();
    expect(screen.queryByText(/Starter Question/)).not.toBeInTheDocument();
  });

  it("never calls the admin endpoint for a non-admin", async () => {
    asAdmin(false);
    renderAt("/collections/slot-set");

    expect(await screen.findByRole("switch", { name: "Anyone with the link can view" })).toBeEnabled();
    expect(screen.queryByText("Starter Question 3")).not.toBeInTheDocument();
    expect(adminStarterQuizApi.get).not.toHaveBeenCalled();
  });
});
