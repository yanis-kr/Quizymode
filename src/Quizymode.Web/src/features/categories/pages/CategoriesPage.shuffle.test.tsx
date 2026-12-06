import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import CategoriesPage from "./CategoriesPage";
import { categoriesApi } from "@/api/categories";
import { keywordsApi } from "@/api/keywords";
import { itemsApi } from "@/api/items";
import { featuredApi } from "@/api/featured";
import { gamesApi } from "@/api/games";
import { installMemoryLocalStorage } from "@/test/memoryStorage";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));
vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/keywords", () => ({
  keywordsApi: {
    getNavigationKeywords: vi.fn(),
    getKeywordDescriptions: vi.fn(),
    getItemTagKeywords: vi.fn(),
  },
}));
vi.mock("@/api/items", () => ({ itemsApi: { getAll: vi.fn() } }));
vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));
vi.mock("@/api/games", () => ({ gamesApi: { getRoster: vi.fn() } }));
vi.mock("@/api/taxonomy", () => ({
  taxonomyApi: { getAll: vi.fn().mockResolvedValue({ categories: [] }), suggest: vi.fn() },
}));
vi.mock("@/api/ratings", () => ({
  ratingsApi: {
    getStats: vi.fn().mockResolvedValue({ averageStars: null, count: 0 }),
    getBulk: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock("@/hooks/useListenAll", () => ({
  useListenAll: () => ({ listenState: "idle", handleButton: vi.fn(), isSupported: false }),
}));
vi.mock("@/components/ItemRatingsComments", () => ({ default: () => null }));
vi.mock("@/components/ItemCollectionsModal", () => ({ default: () => null }));
vi.mock("@/components/ItemCollectionControls", () => ({ ItemCollectionControls: () => null }));

const TOTAL = 12;
const LEAF = "/categories/languages/german/idioms";

const makeItem = (index: number) =>
  ({
    id: `item-${index}`,
    category: "Languages",
    isPrivate: false,
    question: `Question ${index}`,
    correctAnswer: `Answer ${index}`,
    incorrectAnswers: ["x"],
    explanation: "",
    createdAt: "2026-01-01T00:00:00Z",
    keywords: [],
    collections: [],
  }) as never;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderAt(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[url]}>
          <LocationProbe />
          <Routes>
            <Route path="/categories/:category/:kw1/:kw2" element={<CategoriesPage />} />
            <Route path="/categories/:category/:kw1" element={<CategoriesPage />} />
            <Route path="/categories/:category" element={<CategoriesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

const currentParams = () =>
  new URL(screen.getByTestId("location").textContent ?? "", "http://x").searchParams;

const currentPath = () => new URL(screen.getByTestId("location").textContent ?? "", "http://x").pathname;

type GetAllOptions = { shuffleSeed?: string } | undefined;
// The landing header also counts the scope with a pageSize=1 request; only List requests matter here.
const listCalls = () => vi.mocked(itemsApi.getAll).mock.calls.filter((call) => call[6] !== 1);
const lastCall = () => listCalls().at(-1)!;
const lastSeed = () => (lastCall()[7] as GetAllOptions)?.shuffleSeed;

describe("Shuffle on category Lists (#996)", () => {
  let total = TOTAL;

  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    total = TOTAL;
    vi.mocked(categoriesApi.getAll).mockResolvedValue({
      categories: [{ category: "Languages", count: 10, description: "Languages", averageRating: null }],
    } as never);
    vi.mocked(keywordsApi.getNavigationKeywords).mockResolvedValue({ keywords: [] } as never);
    vi.mocked(keywordsApi.getKeywordDescriptions).mockResolvedValue({ keywords: [] } as never);
    vi.mocked(keywordsApi.getItemTagKeywords).mockResolvedValue({ names: [] });
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] });
    vi.mocked(gamesApi.getRoster).mockResolvedValue({ items: [], scopes: [] } as never);
    vi.mocked(itemsApi.getAll).mockImplementation(async (_c, _p, _k, _col, _r, page = 1, pageSize = 10) => {
      const all = Array.from({ length: total }, (_, i) => makeItem(i + 1));
      const start = (page - 1) * pageSize;
      return {
        items: all.slice(start, start + pageSize),
        totalCount: total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
      } as never;
    });
  });

  it("AC 3.5.23 opens an unseeded List in the existing order with a Shuffle button", async () => {
    renderAt(`${LEAF}?view=items`);
    expect(await screen.findByRole("button", { name: "Shuffle" })).toBeInTheDocument();
    expect(lastSeed()).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Remove shuffle, back to default order" })).not.toBeInTheDocument();
  });

  it("AC 3.5.24 Shuffle on a later page sets a valid seed, returns to page 1 and keeps filters and page size", async () => {
    const user = userEvent.setup({ delay: null });
    renderAt(`${LEAF}?view=items&page=3&pagesize=5&keywords=funny`);
    const button = await screen.findByRole("button", { name: "Shuffle" });

    await user.click(button);

    await waitFor(() => expect(currentParams().get("random")).toMatch(/^[A-Za-z0-9]{6,32}$/));
    const seed = currentParams().get("random")!;
    expect(currentParams().get("page")).toBe("1");
    expect(currentParams().get("pagesize")).toBe("5");
    expect(currentParams().get("keywords")).toBe("funny");
    await waitFor(() => expect(lastSeed()).toBe(seed));
    expect(lastCall()[5]).toBe(1);
    expect(lastCall()[6]).toBe(5);

    // Focus stays on the button, which now reads Reshuffle, and the live region announces the result.
    const reshuffle = await screen.findByRole("button", { name: "Reshuffle" });
    expect(reshuffle).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Questions shuffled."));

    await user.click(reshuffle);
    await waitFor(() => expect(currentParams().get("random")).not.toBe(seed));
    expect(currentParams().get("random")).toMatch(/^[A-Za-z0-9]{6,32}$/);
  });

  it.each(["", "ab", "bad-seed!"])("AC 3.5.23 drops the invalid random value %j and loads the default order", async (value) => {
    renderAt(`${LEAF}?view=items&random=${encodeURIComponent(value)}`);
    await screen.findByRole("button", { name: "Shuffle" });
    await waitFor(() => expect(currentParams().has("random")).toBe(false));
    for (const call of listCalls()) {
      expect((call[7] as GetAllOptions)?.shuffleSeed).toBeUndefined();
    }
  });

  it("AC 3.5.25 paging keeps the seed and forwards it", async () => {
    const user = userEvent.setup({ delay: null });
    renderAt(`${LEAF}?view=items&pagesize=5&random=abc123xyz`);
    await screen.findByText("Question 1");
    expect(lastSeed()).toBe("abc123xyz");

    await user.click(screen.getAllByRole("button", { name: /next/i })[0]);

    await waitFor(() => expect(currentParams().get("page")).toBe("2"));
    expect(currentParams().get("random")).toBe("abc123xyz");
    await waitFor(() => expect(lastCall()[5]).toBe(2));
    expect(lastSeed()).toBe("abc123xyz");
  });

  it("AC 3.5.25 forwards the seed on the client-filtered request (pageSize 1000)", async () => {
    renderAt(`${LEAF}?view=items&search=Question&random=abc123xyz`);
    await screen.findByText("Question 1");
    expect(lastCall()[6]).toBe(1000);
    expect(lastSeed()).toBe("abc123xyz");
  });

  it("AC 3.5.26 the Shuffled order chip removes the seed and returns to page 1", async () => {
    const user = userEvent.setup({ delay: null });
    renderAt(`${LEAF}?view=items&page=2&pagesize=5&random=abc123xyz`);
    const chip = await screen.findByRole("button", { name: "Remove shuffle, back to default order" });
    expect(chip).toHaveTextContent("Shuffled order");

    await user.click(chip);

    await waitFor(() => expect(currentParams().has("random")).toBe(false));
    expect(currentParams().get("page")).toBe("1");
    expect(currentParams().get("pagesize")).toBe("5");
    await waitFor(() => expect(lastSeed()).toBeUndefined());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Default order restored."));
  });

  it("AC 3.5.26 Clear all also removes the seed", async () => {
    const user = userEvent.setup({ delay: null });
    renderAt(`${LEAF}?view=items&keywords=funny&random=abc123xyz`);
    await user.click(await screen.findByRole("button", { name: /^Filters/ }));
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(currentParams().has("random")).toBe(false));
    expect(currentParams().get("page")).toBe("1");
  });

  it("AC 3.5.26 removing a topic chip (a scope path change) drops the seed; removing a tag chip keeps it", async () => {
    const user = userEvent.setup({ delay: null });
    renderAt(`${LEAF}?view=items&keywords=funny&random=abc123xyz`);

    await user.click(await screen.findByRole("button", { name: "Remove filter funny" }));
    await waitFor(() => expect(currentParams().has("keywords")).toBe(false));
    expect(currentParams().get("random")).toBe("abc123xyz");

    await user.click(screen.getByRole("button", { name: "Remove filter idioms" }));
    await waitFor(() => expect(currentPath()).toBe("/categories/languages/german"));
    expect(currentParams().has("random")).toBe(false);
  });

  it("AC 3.5.26 the item-detail link returns to the seeded List", async () => {
    renderAt(`${LEAF}?view=items&random=abc123xyz`);
    await screen.findByText("Question 1");
    const link = screen.getAllByTitle("View question details")[0];
    const returnUrl = new URL(link.getAttribute("href")!, "http://x").searchParams.get("return");
    expect(returnUrl).toContain("random=abc123xyz");
  });

  it("AC 3.5.27 hides Shuffle when fewer than 2 questions match", async () => {
    total = 1;
    renderAt(`${LEAF}?view=items`);
    await screen.findByText("Question 1");
    expect(screen.queryByRole("button", { name: /shuffle/i })).not.toBeInTheDocument();
  });

  it("AC 3.5.23 shows Shuffle on category-level and all-categories Lists", async () => {
    const { unmount } = renderAt("/categories/languages?view=items");
    expect(await screen.findByRole("button", { name: "Shuffle" })).toBeInTheDocument();
    unmount();
    renderAt("/categories/all?view=items");
    expect(await screen.findByRole("button", { name: "Shuffle" })).toBeInTheDocument();
  });
});
