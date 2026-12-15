import { addLocalReviewItems } from "@/features/learningLoop/localReviewList";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import HomePage from "./HomePage";
import { categoriesApi } from "@/api/categories";
import { recentlyAddedApi } from "@/api/recentlyAdded";
import { featuredApi, type FeaturedSetDto } from "@/api/featured";

vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/recentlyAdded", () => ({ recentlyAddedApi: { get: vi.fn() } }));
vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));
vi.mock("@/api/learningLoop", () => ({
  interestsApi: { popularCategories: vi.fn().mockResolvedValue([]), get: vi.fn(), replace: vi.fn() },
  reviewQueueApi: { getSummary: vi.fn() },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false }) }));

/** The grid shows 8 tiles at the `sm` breakpoint (min-width 640px) and above, 6 below it. */
function mockViewport(wide: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: wide && query === "(min-width: 640px)",
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

const makeSets = (count: number, overrides: Partial<FeaturedSetDto> = {}): FeaturedSetDto[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `set-${index + 1}`,
    displayName: `Topic ${index + 1}`,
    categorySlug: "science",
    navKeyword1: `kw${index + 1}`,
    navKeyword2: null,
    itemCount: 10,
    lastModifiedAt: null,
    sortOrder: index + 1,
    ...overrides,
  }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

const lane = async () => screen.findByRole("region", { name: "Featured topics" });
const tileNames = (region: HTMLElement) =>
  within(region)
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);

describe("HomePage Featured topics grid (#1117)", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.clearAllMocks();
    mockViewport(false);
    vi.mocked(categoriesApi.getAll).mockResolvedValue({ categories: [] });
    vi.mocked(recentlyAddedApi.get).mockResolvedValue({ entries: [] });
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: makeSets(10), collections: [] });
  });

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: originalMatchMedia });
  });

  it("AC1: shows 6 tiles on a phone in admin order with Fun expressions fourth", async () => {
    renderPage();

    await waitFor(async () => expect(tileNames(await lane())).toHaveLength(6));
    expect(tileNames(await lane())).toEqual(["Topic 1", "Topic 2", "Topic 3", "Fun expressions", "Topic 4", "Topic 5"]);
  });

  it("AC1: shows 8 tiles on a wide screen, counting Fun expressions, without duplicates", async () => {
    mockViewport(true);
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [...makeSets(10), ...makeSets(1)], collections: [] });
    renderPage();

    await waitFor(async () => expect(tileNames(await lane())).toHaveLength(8));
    const names = tileNames(await lane());
    expect(names.slice(0, 5)).toEqual(["Topic 1", "Topic 2", "Topic 3", "Fun expressions", "Topic 4"]);
    expect(new Set(names).size).toBe(8);
  });

  it("AC1: Fun expressions is last when there are fewer than 3 admin rows", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: makeSets(2), collections: [] });
    renderPage();

    await waitFor(async () => expect(tileNames(await lane())).toEqual(["Topic 1", "Topic 2", "Fun expressions"]));
  });

  it("AC2: Show all topics expands in place, keeps focus and becomes Show fewer", async () => {
    renderPage();

    const button = await screen.findByRole("button", { name: "Show all topics" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    button.focus();
    fireEvent.click(button);

    const fewer = screen.getByRole("button", { name: "Show fewer" });
    expect(fewer).toHaveAttribute("aria-expanded", "true");
    expect(fewer).toHaveFocus();
    expect(tileNames(await lane())).toHaveLength(11);

    fireEvent.click(fewer);
    expect(screen.getByRole("button", { name: "Show all topics" })).toHaveFocus();
    expect(tileNames(await lane())).toHaveLength(6);
  });

  it.each([
    ["phone", false, 5],
    ["wide screen", true, 7],
  ])("AC2: no Show all topics button with exactly the %s limit of tiles", async (_name, wide, rows) => {
    mockViewport(wide);
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: makeSets(rows), collections: [] });
    renderPage();

    await waitFor(async () => expect(tileNames(await lane())).toHaveLength(rows + 1));
    expect(screen.queryByRole("button", { name: /Show all topics|Show fewer/ })).not.toBeInTheDocument();
  });

  it("AC3: a topic with no public questions is not shown", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue({
      sets: [...makeSets(1), ...makeSets(1, { id: "empty", displayName: "Empty topic", itemCount: 0 })],
      collections: [],
    });
    renderPage();

    expect(await within(await lane()).findByRole("link", { name: /Topic 1/ })).toBeInTheDocument();
    expect(screen.queryByText("Empty topic")).not.toBeInTheDocument();
  });

  it("AC3: while featured topics fail the hero, Fun expressions and category browsing stay", async () => {
    vi.mocked(featuredApi.get).mockRejectedValue(new Error("featured down"));
    renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(within(await lane()).getByRole("link", { name: /Fun expressions/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /exams/i })).toHaveAttribute("href", "/categories/exams");
    expect(featuredApi.get).toHaveBeenCalledTimes(1);
  });

  it("AC7: the full Home order is hero, Featured topics, Today, Recently Added, Categories", async () => {
    vi.mocked(recentlyAddedApi.get).mockResolvedValue({
      entries: [
        { type: "collection", createdAt: "2026-01-01T00:00:00Z", itemCount: 3, categorySlug: null, navKeyword1: null, navKeyword2: null, collectionId: "c1", name: "Alpha", description: null },
      ],
    });
    // Today only shows when it has a card (#1113): one saved mistake gives it a Review mistakes card.
    addLocalReviewItems(["00000000-0000-4000-8000-000000000001"]);
    renderPage();

    const hero = screen.getByRole("heading", { level: 1 });
    const featured = await lane();
    const today = await screen.findByRole("heading", { name: "Today" });
    const recent = await screen.findByRole("heading", { name: "Recently Added" });
    const categories = screen.getByText("Categories", { selector: "div" });
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(hero, featured)).toBe(true);
    expect(follows(featured, today)).toBe(true);
    expect(follows(today, recent)).toBe(true);
    expect(follows(recent, categories)).toBe(true);
  });
});
