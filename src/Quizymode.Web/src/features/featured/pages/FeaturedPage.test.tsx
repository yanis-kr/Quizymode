import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { featuredApi } from "@/api/featured";
import FeaturedPage from "./FeaturedPage";

vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mockNavigate,
}));

const topic = (id: string, displayName: string, itemCount: number) => ({
  id,
  displayName,
  categorySlug: "geography",
  navKeyword1: "capitals",
  navKeyword2: null,
  itemCount,
  lastModifiedAt: null,
  sortOrder: 1,
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FeaturedPage />
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

describe("FeaturedPage questions and topics wording (#922)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AC 3.4.12 opens on the Topics tab and counts questions in the singular and plural (#922)", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue({
      sets: [topic("f1", "World Capitals", 12), topic("f2", "One Capital", 1)],
      collections: [],
    } as never);

    renderPage();

    expect(await screen.findByRole("button", { name: /World Capitals/ })).toHaveTextContent("12 questions");
    expect(screen.getByRole("button", { name: /One Capital/ })).toHaveTextContent("1 question");
    expect(screen.getByRole("button", { name: /One Capital/ })).not.toHaveTextContent("1 questions");
    expect(screen.getByRole("button", { name: "Topics" })).toBeInTheDocument();
    expect(screen.getAllByText("Topic")).toHaveLength(2);
    // Admin order is the default, so update dates are not shown until Last Modified is chosen (#1117).
    expect(screen.queryByText(/^Updated /)).not.toBeInTheDocument();
    expect(screen.getByText(/Hand-picked topics and collections\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\b(item|items|sets)\b/i);
  });

  it("AC 3.4.12 names the empty tabs in the new wording and counts questions on collections (#922)", async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] });
    const { unmount } = renderPage();

    expect(await screen.findByText("No featured topics yet. Check back soon.")).toBeInTheDocument();
    // #1119: with no featured collection the Collections tab is hidden.
    expect(screen.queryByRole("button", { name: "Collections" })).not.toBeInTheDocument();
    unmount();

    vi.mocked(featuredApi.get).mockResolvedValue({
      sets: [],
      collections: [
        {
          id: "fc1",
          collectionId: "11111111-1111-4111-8111-111111111111",
          displayName: "Aha Trivia",
          description: null,
          itemCount: 1,
          lastModifiedAt: null,
          sortOrder: 1,
        },
      ],
    } as never);
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Collections" }));
    expect(screen.getByRole("button", { name: /Aha Trivia/ })).toHaveTextContent("1 question");
  });
});

describe("FeaturedPage has no starter fallback (#1119)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hides the Collections tab when no collection is featured", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] } as never);
    renderPage();

    await screen.findByRole("button", { name: "Topics" });
    expect(screen.queryByRole("button", { name: "Collections" })).not.toBeInTheDocument();
  });

  it("lists only the featured collections, with no starter card", async () => {
    const user = userEvent.setup();
    vi.mocked(featuredApi.get).mockResolvedValue({
      sets: [],
      collections: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          collectionId: "22222222-2222-4222-8222-222222222222",
          displayName: "Zebra Facts",
          description: null,
          itemCount: 5,
          lastModifiedAt: "2026-01-01T00:00:00Z",
          sortOrder: 0,
        },
      ],
    } as never);
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Collections" }));
    expect(screen.getByRole("button", { name: /Zebra Facts/ })).toBeInTheDocument();
    expect(screen.queryByText(/Starter/)).not.toBeInTheDocument();
  });
});

describe("FeaturedPage admin order (#1117)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AC5 lists topics and collections in the order the server sends them by default", async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(featuredApi.get).mockResolvedValue({
      sets: [
        { ...topic("f1", "Zulu Topic", 3), lastModifiedAt: "2026-01-01T00:00:00Z" },
        { ...topic("f2", "Alpha Topic", 3), lastModifiedAt: "2026-06-01T00:00:00Z" },
      ],
      collections: [
        { id: "c1", collectionId: "11111111-1111-4111-8111-111111111111", displayName: "Zulu Collection", description: null, itemCount: 2, lastModifiedAt: "2026-01-01T00:00:00Z", sortOrder: 1 },
        { id: "c2", collectionId: "22222222-2222-4222-8222-222222222222", displayName: "Alpha Collection", description: null, itemCount: 2, lastModifiedAt: "2026-06-01T00:00:00Z", sortOrder: 2 },
      ],
    } as never);
    renderPage();

    expect(await screen.findByRole("button", { name: "Featured order" })).toBeInTheDocument();
    const names = (pattern: RegExp) => screen.getAllByRole("button", { name: pattern }).map((button) => button.textContent ?? "");
    let order = names(/Topic$|Topic\d|Zulu Topic|Alpha Topic/).filter((text) => /Zulu Topic|Alpha Topic/.test(text));
    expect(order[0]).toContain("Zulu Topic");
    expect(order[1]).toContain("Alpha Topic");

    await user.click(screen.getByRole("button", { name: "Collections" }));
    order = names(/Zulu Collection|Alpha Collection/);
    expect(order[0]).toContain("Zulu Collection");
    expect(order[1]).toContain("Alpha Collection");

    await user.click(screen.getByRole("button", { name: "Last Modified" }));
    order = names(/Zulu Collection|Alpha Collection/);
    expect(order[0]).toContain("Alpha Collection");
  });
});
