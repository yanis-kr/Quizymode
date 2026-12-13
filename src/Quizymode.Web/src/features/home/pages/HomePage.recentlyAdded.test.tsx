import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import HomePage from "./HomePage";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { writeLocalInterests } from "@/features/learningLoop/localLearningState";
import { categoriesApi } from "@/api/categories";
import { featuredApi } from "@/api/featured";
import { recentlyAddedApi, type RecentlyAddedEntry } from "@/api/recentlyAdded";

vi.mock("@/api/categories", () => ({ categoriesApi: { getAll: vi.fn() } }));
vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));
vi.mock("@/api/recentlyAdded", () => ({ recentlyAddedApi: { get: vi.fn() } }));
vi.mock("@/api/learningLoop", () => ({
  interestsApi: { popularCategories: vi.fn().mockResolvedValue([]), get: vi.fn(), replace: vi.fn() },
  dailyQuizApi: { get: vi.fn() },
  reviewQueueApi: { getSummary: vi.fn() },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false }) }));

const topic = (categorySlug: string, navKeyword1: string, navKeyword2: string | null = null): RecentlyAddedEntry => ({
  type: "topic",
  createdAt: "2026-12-12T00:00:00Z",
  itemCount: 50,
  categorySlug,
  navKeyword1,
  navKeyword2,
  collectionId: null,
  name: null,
  description: null,
});

const collection: RecentlyAddedEntry = {
  type: "collection",
  createdAt: "2026-11-12T00:00:00Z",
  itemCount: 1,
  categorySlug: null,
  navKeyword1: null,
  navKeyword2: null,
  collectionId: "11111111-1111-1111-1111-111111111111",
  name: "GenAI Exams",
  description: "Practice sets",
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

const lane = () => screen.findByRole("region", { name: "Recently Added" });

describe("HomePage Recently Added lane (#1078)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    vi.mocked(categoriesApi.getAll).mockResolvedValue({ categories: [] });
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] });
    vi.mocked(recentlyAddedApi.get).mockResolvedValue({
      entries: [topic("languages", "hindi"), topic("exams", "openai"), topic("exams", "gcp", "genai-fundamentals"), collection],
    });
  });

  it("AC 3.0.6a lists topics and collections in the order the server sent, with their type, name and count", async () => {
    renderPage();

    const links = within(await lane()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/categories/languages/hindi",
      "/categories/exams/openai",
      "/categories/exams/gcp/genai-fundamentals",
      "/collections/11111111-1111-1111-1111-111111111111/genai+exams",
    ]);
    expect(links[0]).toHaveTextContent(/Topic.*50 questions.*Hindi.*Languages/);
    expect(links[1]).toHaveTextContent("OpenAI");
    expect(links[2]).toHaveTextContent(/GenAI Fundamentals.*Exams › GCP/);
    expect(links[3]).toHaveTextContent(/Collection.*1 question.*GenAI Exams.*Practice sets/);
  });

  it("AC 3.0.6a has no Show all link and no longer says Recently Added Collections", async () => {
    renderPage();

    expect(within(await lane()).queryByRole("link", { name: /show all/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Recently Added Collections")).not.toBeInTheDocument();
  });

  it("AC 3.0.6a is visible on the focused Home without opening Explore all topics", async () => {
    writeLocalInterests(["history"]);
    renderPage();

    const region = await lane();
    expect(await screen.findByText("Explore all topics")).toBeInTheDocument();
    expect(region.closest("details")).toBeNull();
  });

  it.each([
    ["is empty", () => vi.mocked(recentlyAddedApi.get).mockResolvedValue({ entries: [] })],
    ["fails", () => vi.mocked(recentlyAddedApi.get).mockRejectedValue(new Error("down"))],
  ])("is hidden when the response %s", async (_name, arrange) => {
    arrange();
    renderPage();

    await vi.waitFor(() => expect(recentlyAddedApi.get).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Recently Added" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /play a 5-question quiz/i })).toBeInTheDocument();
  });
});
