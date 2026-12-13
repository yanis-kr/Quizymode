import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AdminStarterQuizPage from "./AdminStarterQuizPage";
import { StarterQuizCard } from "../components/StarterQuizCard";
import { adminStarterQuizApi, starterQuizSchema, type StarterQuizAdmin, type StarterSlot } from "@/api/adminStarterQuiz";
import { collectionsApi } from "@/api/collections";

const mockUseAuth = vi.fn();
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => mockUseAuth() }));
vi.mock("@/api/adminStarterQuiz", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/adminStarterQuiz")>()),
  adminStarterQuizApi: { get: vi.fn(), assignSlot: vi.fn() },
}));
vi.mock("@/api/collections", () => ({ collectionsApi: { getAll: vi.fn(), create: vi.fn() } }));
vi.mock("@/components/study/QuestionImage", () => ({ QuestionImage: () => null }));

const slot = (number: number, patch: Partial<StarterSlot> = {}): StarterSlot => ({
  slot: number,
  collectionId: `c${number}`,
  collectionName: `Slot set ${number}`,
  isOwnedByCaller: true,
  itemCount: 10,
  eligibleCount: 9,
  warnings: [],
  ...patch,
});

const emptySlot = (number: number) =>
  slot(number, { collectionId: null, collectionName: null, isOwnedByCaller: false, itemCount: 0, eligibleCount: 0 });

const preview = Array.from({ length: 5 }, (_, i) => ({
  id: `item-${i + 1}`,
  question: `Preview question ${i + 1}`,
  correctAnswer: `Answer ${i + 1}`,
})) as unknown as StarterQuizAdmin["preview"];

const ready: StarterQuizAdmin = { slots: [1, 2, 3, 4, 5].map((n) => slot(n)), preview, failingSlot: null };
const withEmptySlot: StarterQuizAdmin = {
  slots: [slot(1), emptySlot(2), slot(3, { isOwnedByCaller: false }), slot(4, { eligibleCount: 0, warnings: [{ code: "noneEligible", message: "No question in the collection can be shown." }] }), slot(5)],
  preview: null,
  failingSlot: 2,
};

const own = (id: string, name: string, isPublic = false) => ({
  id,
  name,
  isPublic,
  itemCount: 3,
  createdBy: "admin",
  createdAt: "2026-01-01T00:00:00Z",
});

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin" element={<StarterQuizCard />} />
          <Route path="/admin/starter-quiz" element={<AdminStarterQuizPage />} />
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const row = async (number: number) => screen.findByRole("region", { name: `Starter Question ${number}` });

describe("Admin Starter Quiz (#1083)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isAdmin: true, isLoading: false });
    vi.mocked(collectionsApi.getAll).mockResolvedValue({ collections: [] });
  });

  it("shows readiness on the card and links to the page", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(ready);
    renderAt("/admin");

    expect(await screen.findByText("5 of 5 ready")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /starter quiz/i })).toHaveAttribute("href", "/admin/starter-quiz");
  });

  it("counts empty and nothing-eligible slots as needing attention", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(withEmptySlot);
    renderAt("/admin");

    expect(await screen.findByText("2 need attention")).toBeInTheDocument();
  });

  it("makes no request and redirects for a non-admin", () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isAdmin: false, isLoading: false });
    renderAt("/admin/starter-quiz");

    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(adminStarterQuizApi.get).not.toHaveBeenCalled();
  });

  it("shows five numbered rows with themes, counts and the preview", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(ready);
    renderAt("/admin/starter-quiz");

    const themes = ["Flag", "Geography map", "Famous quote", "Brain teaser", "Surprising fact"];
    for (const [index, theme] of themes.entries()) {
      const section = await row(index + 1);
      expect(within(section).getByText(theme)).toBeInTheDocument();
      expect(within(section).getByText("10 total, 9 eligible")).toBeInTheDocument();
      expect(within(section).getByRole("link", { name: "Manage questions" })).toHaveAttribute("href", `/collections/c${index + 1}`);
    }
    expect(screen.getByText(/Preview question 5/)).toBeInTheDocument();
  });

  it("shows warnings, the failing slot, and Manage questions only to the owner", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(withEmptySlot);
    renderAt("/admin/starter-quiz");

    expect(within(await row(4)).getByText("No question in the collection can be shown.")).toBeInTheDocument();
    expect(within(await row(3)).queryByRole("link", { name: "Manage questions" })).not.toBeInTheDocument();
    expect(within(await row(2)).getByRole("button", { name: "Create collection" })).toBeInTheDocument();
    expect(screen.getByText(/No preview: Starter Question 2/)).toBeInTheDocument();
  });

  it("creates only one private collection on a double click and assigns it", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(withEmptySlot);
    vi.mocked(collectionsApi.create).mockResolvedValue(own("new-id", "Starter Question 2") as never);
    vi.mocked(adminStarterQuizApi.assignSlot).mockResolvedValue(ready);
    renderAt("/admin/starter-quiz");

    const create = within(await row(2)).getByRole("button", { name: "Create collection" });
    fireEvent.click(create);
    fireEvent.click(create);

    await waitFor(() => expect(adminStarterQuizApi.assignSlot).toHaveBeenCalledWith(2, "new-id"));
    expect(collectionsApi.create).toHaveBeenCalledTimes(1);
    expect(collectionsApi.create).toHaveBeenCalledWith({ name: "Starter Question 2", isPublic: false, isDiscoverable: false });
    expect(adminStarterQuizApi.assignSlot).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("5 of 5 ready")).toBeInTheDocument();
  });

  it("reuses an own unassigned collection of the slot's name", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(withEmptySlot);
    vi.mocked(collectionsApi.getAll).mockResolvedValue({ collections: [own("left-over", "Starter Question 2")] });
    vi.mocked(adminStarterQuizApi.assignSlot).mockResolvedValue(ready);
    renderAt("/admin/starter-quiz");

    fireEvent.click(within(await row(2)).getByRole("button", { name: "Create collection" }));

    await waitFor(() => expect(adminStarterQuizApi.assignSlot).toHaveBeenCalledWith(2, "left-over"));
    expect(collectionsApi.create).not.toHaveBeenCalled();
  });

  it("changes a slot to another unused private collection and shows a refusal under it", async () => {
    vi.mocked(adminStarterQuizApi.get).mockResolvedValue(ready);
    vi.mocked(collectionsApi.getAll).mockResolvedValue({
      collections: [own("c2", "Used elsewhere"), own("pub", "Public one", true), own("other", "Spare set")],
    });
    vi.mocked(adminStarterQuizApi.assignSlot).mockRejectedValue(new Error("refused"));
    renderAt("/admin/starter-quiz");

    const section = await row(1);
    fireEvent.click(within(section).getByRole("button", { name: "Change" }));
    const select = await within(section).findByLabelText("Collection for Starter Question 1");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a collection", "Spare set (3)"]);
    fireEvent.change(select, { target: { value: "other" } });
    fireEvent.click(within(section).getByRole("button", { name: "Assign" }));

    await waitFor(() => expect(adminStarterQuizApi.assignSlot).toHaveBeenCalledWith(1, "other"));
    expect(await within(section).findByRole("alert")).toHaveTextContent("could not be updated");
  });

  it("offers Retry when loading fails", async () => {
    vi.mocked(adminStarterQuizApi.get).mockRejectedValueOnce(new Error("down")).mockResolvedValue(ready);
    renderAt("/admin/starter-quiz");

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await row(1)).toBeInTheDocument();
  });

  it("rejects a response without five slots", () => {
    expect(starterQuizSchema.safeParse({ slots: [slot(1)], preview: null, failingSlot: 2 }).success).toBe(false);
    expect(starterQuizSchema.safeParse(withEmptySlot).success).toBe(true);
  });
});
