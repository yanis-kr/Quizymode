import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import CollectionDetailPage from "./CollectionDetailPage";
import { collectionsApi } from "@/api/collections";
import { installMemoryLocalStorage } from "@/test/memoryStorage";

const { auth, currentUser } = vi.hoisted(() => ({
  auth: { isAuthenticated: false, isLoading: false },
  currentUser: { id: null as string | null },
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useCurrentUserId", () => ({ useCurrentUserId: () => currentUser.id }));
vi.mock("@/api/studyPlans", () => ({ studyPlansApi: { list: vi.fn().mockResolvedValue([]), upsert: vi.fn(), remove: vi.fn() } }));
vi.mock("@/hooks/useListenAll", () => ({
  useListenAll: () => ({ listenState: "idle", handleButton: vi.fn(), isSupported: false }),
}));
vi.mock("@/components/ItemListSection", () => ({ default: () => <div data-testid="item-list" /> }));
vi.mock("@/components/ItemCollectionsModal", () => ({ default: () => null }));
vi.mock("@/components/ItemCollectionControls", () => ({ ItemCollectionControls: () => null }));
vi.mock("@/components/ScopeSecondaryBar", () => ({ ScopeSecondaryBar: () => null }));
vi.mock("../components/ShareCollectionButton", () => ({ ShareCollectionButton: () => null }));
vi.mock("../components/CollectionVisibilityToggles", () => ({ CollectionVisibilityToggles: () => null }));
vi.mock("../components/ChildCollectionsSection", () => ({ ChildCollectionsSection: () => null }));
vi.mock("../components/TopicMembersSection", () => ({ TopicMembersSection: () => null }));
vi.mock("@/api/collections", () => ({
  collectionsApi: {
    getById: vi.fn(),
    getItems: vi.fn(),
    getRating: vi.fn(),
    getBookmarkedBy: vi.fn(),
    listChildCollections: vi.fn(),
    listTopicMembers: vi.fn(),
  },
}));

function renderPage(isPublic: boolean) {
  vi.mocked(collectionsApi.getById).mockResolvedValue({
    id: "c1",
    name: "Bio Set",
    description: null,
    createdBy: "owner-id",
    createdAt: "2026-01-01T00:00:00Z",
    itemCount: 0,
    isPublic,
    isDiscoverable: false,
  } as Awaited<ReturnType<typeof collectionsApi.getById>>);
  return render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/collections/c1"]}>
          <Routes>
            <Route path="/collections/:id" element={<CollectionDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

const reportButton = () => screen.queryByRole("button", { name: "Report collection" });

describe("CollectionDetailPage report action (#945)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    vi.mocked(collectionsApi.getItems).mockResolvedValue({ items: [] } as unknown as Awaited<
      ReturnType<typeof collectionsApi.getItems>
    >);
    vi.mocked(collectionsApi.getRating).mockResolvedValue({ count: 0, averageStars: null, myStars: null } as never);
    vi.mocked(collectionsApi.getBookmarkedBy).mockResolvedValue({ bookmarkedBy: [] } as never);
  });

  it.each([
    { who: "a signed-out visitor", signedIn: false, loading: false, userId: null, isPublic: true, shown: true },
    { who: "a signed-in non-owner", signedIn: true, loading: false, userId: "someone-else", isPublic: true, shown: true },
    { who: "the owner", signedIn: true, loading: false, userId: "owner-id", isPublic: true, shown: false },
    { who: "the owner of a private collection", signedIn: true, loading: false, userId: "owner-id", isPublic: false, shown: false },
    { who: "another user of a private collection", signedIn: true, loading: false, userId: "someone-else", isPublic: false, shown: false },
    { who: "a signed-out viewer of a private collection", signedIn: false, loading: false, userId: null, isPublic: false, shown: false },
    { who: "a signed-in user whose id is not known yet", signedIn: true, loading: false, userId: null, isPublic: true, shown: false },
    { who: "a visitor while sign-in is still loading", signedIn: false, loading: true, userId: null, isPublic: true, shown: false },
  ])("shown=$shown for $who", async ({ signedIn, loading, userId, isPublic, shown }) => {
    auth.isAuthenticated = signedIn;
    auth.isLoading = loading;
    currentUser.id = userId;

    renderPage(isPublic);

    await screen.findByRole("button", { name: "Details" });
    await screen.findAllByText("Bio Set");
    if (shown) expect(reportButton()).toBeInTheDocument();
    else expect(reportButton()).not.toBeInTheDocument();
  });
});
