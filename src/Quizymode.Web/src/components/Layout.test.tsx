import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { USER_GUIDE_URL } from "@/utils/userGuideLink";
import { starterApi } from "@/api/starter";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { addPendingDailyCompletion, recordLocalDailyCompletion, utcToday } from "@/features/learningLoop/localLearningState";
import Layout from "./Layout";

const authState = vi.hoisted(() => ({ isAuthenticated: false }));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    isAuthenticated: authState.isAuthenticated,
    userId: authState.isAuthenticated ? "user-1" : null,
    logout: vi.fn(),
    username: null,
    email: null,
    isAdmin: false,
  }),
}));

vi.mock("@/api/users", () => ({
  usersApi: {
    getCurrent: vi.fn(),
    getPolicyAcceptanceStatus: vi.fn(),
  },
}));

vi.mock("@/api/starter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/starter")>()),
  starterApi: { getStreak: vi.fn() },
}));

vi.mock("./UserProfileModal", () => ({
  default: () => null,
}));

vi.mock("@/features/feedback/components/FeedbackDialog", () => ({
  default: () => null,
}));

function renderLayout(initialEntries: string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={initialEntries}>
          <Layout>
            <div>Page content</div>
          </Layout>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

describe("Layout", () => {
  const originalUserAgent = window.navigator.userAgent;

  beforeEach(() => {
    vi.clearAllMocks();
    authState.isAuthenticated = false;
    installMemoryLocalStorage();
  });

  it("shows no streak chip before the first 5-question quiz (AC 3.32.1)", () => {
    renderLayout();
    expect(screen.queryByTestId("streak-chip")).not.toBeInTheDocument();
  });

  it("shows the guest's browser streak in the header on any page (AC 3.32.1)", () => {
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    renderLayout(["/categories"]);
    expect(screen.getByTestId("streak-chip")).toHaveAccessibleName("1-day streak");
    expect(screen.getByTestId("streak-chip")).toHaveAttribute("href", "/progress");
    expect(screen.getByTestId("streak-chip").className).not.toMatch(/\bbg-amber/);
    expect(screen.getByTestId("streak-chip")).not.toHaveTextContent("🔥");
    expect(screen.getByTestId("streak-flame")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("streak-flame")).toHaveAttribute("data-dimmed", "false");
  });

  it("dims the header flame and explains how to keep the streak when today is not counted (AC 3.32.1)", () => {
    recordLocalDailyCompletion({ date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), correct: 3, total: 5 });
    renderLayout();
    expect(screen.getByTestId("streak-flame")).toHaveAttribute("data-dimmed", "true");
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent("Play today to keep your 1-day streak");
  });

  it("shows the signed-in user's server streak in the header (AC 3.32.1)", async () => {
    authState.isAuthenticated = true;
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 5, completedToday: false });
    renderLayout(["/collections"]);
    expect(await screen.findByTestId("streak-chip")).toHaveAccessibleName("5-day streak");
    expect(screen.getByTestId("streak-chip")).toHaveAttribute("href", "/progress");
  });

  it("counts today for a signed-in user when this account's unsaved completion says so even if the account does not (AC9, #1111)", async () => {
    authState.isAuthenticated = true;
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    addPendingDailyCompletion("user-1", utcToday());
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 2, completedToday: false });
    renderLayout(["/collections"]);
    expect(await screen.findByTestId("streak-chip")).toHaveAccessibleName("3-day streak");
    expect(screen.getByTestId("streak-flame")).toHaveAttribute("data-dimmed", "false");
  });

  it("falls back to the browser ledger without an error when the streak route is 404 (AC12, #1111)", async () => {
    authState.isAuthenticated = true;
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    vi.mocked(starterApi.getStreak).mockResolvedValue(null);
    renderLayout(["/collections"]);
    expect(await screen.findByTestId("streak-chip")).toHaveAccessibleName("1-day streak");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the search trigger in the header and titles /search as Search", () => {
    renderLayout(["/search"]);
    expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute("aria-haspopup", "dialog");
  });

  it.each(["/create/question", "/items/create", "/add-new-item"])(
    "titles %s Write a question (AC 2.2.4, #901)",
    async (path) => {
      renderLayout([path]);
      await waitFor(() => expect(document.title).toBe("Write a question | Quizymode"));
    }
  );

  it("renders no donation link while VITE_DONATION_URL is unset", () => {
    renderLayout();
    expect(screen.queryByRole("link", { name: /Support Quizymode/ })).not.toBeInTheDocument();
  });

  it("shows a My Progress link to /progress only for signed-in users", () => {
    renderLayout();
    expect(screen.queryByRole("link", { name: "My Progress" })).not.toBeInTheDocument();
  });

  it("links signed-in users to /progress from the navigation", () => {
    authState.isAuthenticated = true;
    renderLayout();
    expect(screen.getAllByRole("link", { name: "My Progress" })[0]).toHaveAttribute("href", "/progress");
  });

  it("shows a single Create nav link instead of Add Items and Generate Quiz for signed-in users", () => {
    authState.isAuthenticated = true;
    renderLayout();
    expect(screen.getAllByRole("link", { name: "Create" })[0]).toHaveAttribute("href", "/create");
    expect(screen.queryByRole("link", { name: "Add Items" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Generate Quiz" })).not.toBeInTheDocument();
  });

  it("links anonymous visitors to /games from the navigation, desktop and mobile (AC 3.35.1)", async () => {
    renderLayout();
    expect(screen.getByRole("link", { name: "Games" })).toHaveAttribute("href", "/games");
    await userEvent.click(screen.getByRole("button", { name: "Open main menu" }));
    expect(screen.getAllByRole("link", { name: "Games" })).toHaveLength(2);
  });

  it("hides the Create nav link from anonymous users", () => {
    renderLayout();
    expect(screen.queryByRole("link", { name: "Create" })).not.toBeInTheDocument();
  });

  it.each([
    "/create",
    "/create/notes",
    "/items/add",
    "/add-new-item",
    "/items/create",
    "/items/bulk-create",
    "/items/upload",
    "/study-guides/documents/abc",
  ])("highlights Create on %s", (path) => {
    authState.isAuthenticated = true;
    renderLayout([path]);
    expect(screen.getAllByRole("link", { name: "Create" })[0]).toHaveClass("text-indigo-ink");
  });

  it.each(["/items", "/items/123", "/progress"])("does not highlight Create on %s", (path) => {
    authState.isAuthenticated = true;
    renderLayout([path]);
    expect(screen.getAllByRole("link", { name: "Create" })[0]).not.toHaveClass("text-indigo-ink");
  });

  afterEach(() => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
  });

  it("links to the published user guide for desktop browsers", () => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36",
    });

    renderLayout();

    expect(screen.getByRole("link", { name: "User Guide" })).toHaveAttribute(
      "href",
      USER_GUIDE_URL
    );
  });

  it("links to the published user guide for mobile browsers", () => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    });

    renderLayout();

    expect(screen.getByRole("link", { name: "User Guide" })).toHaveAttribute(
      "href",
      USER_GUIDE_URL
    );
  });

  it("keeps the nav links in the menu below lg so the bar never overflows (#229)", async () => {
    renderLayout();
    const menuButton = screen.getByRole("button", { name: "Open main menu" });
    expect(menuButton).toHaveClass("lg:hidden");
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    const desktopLinks = screen.getByRole("link", { name: "Categories" }).parentElement;
    expect(desktopLinks).toHaveClass("hidden", "lg:flex");
    expect(desktopLinks).not.toHaveClass("sm:flex");

    await userEvent.click(menuButton);

    expect(menuButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("link", { name: "Sign In" })).toHaveLength(2);
  });

  it("has no Ideas footer link and no old map action", () => {
    renderLayout();

    expect(screen.queryByRole("link", { name: "Ideas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Map" })).not.toBeInTheDocument();
  });

  it("applies a fallback title for routes without a page-specific SEO component", async () => {
    renderLayout(["/study-guides/documents"]);

    await waitFor(() => {
      expect(document.title).toBe("My Study Guides | Quizymode");
    });
  });

  it.each([
    ["/games/geography", true],
    ["/games/match-race/geography", true],
    ["/games", false],
    ["/categories", false],
  ])("AC 5.2.73 %s has noindex: %s", async (path, noindex) => {
    document.head.innerHTML = "";
    renderLayout([path]);
    const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null;
    await waitFor(() => expect(robots()).toBe(noindex ? "noindex, follow" : null));
  });

  it.each([
    ["/items", "Questions"],
    ["/items/item-1", "Question Details"],
    ["/items/item-1/edit", "Edit question"],
    ["/items/item-1/comments", "Question Comments"],
  ])("AC 3.6.49 titles %s %s (#923)", async (path, title) => {
    renderLayout([path]);
    await waitFor(() => expect(document.title).toBe(`${title} | Quizymode`));
  });
});
