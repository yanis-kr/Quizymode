import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ItemCollectionsModal from "./ItemCollectionsModal";
import { collectionsApi } from "@/api/collections";
import { itemsApi } from "@/api/items";
import { refusal } from "@/test/refusal";

/** The API's refusal for blocked language (#944). */
const blockedRefusal = () => {
  const error = refusal("Blocked language found. Edit and try again: 1 question (Question).", 400, "Content.Blocked");
  Object.assign(error.response!.data as object, { blockedContent: [{ field: "question", itemId: "item-1" }] });
  return error;
};

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/useActiveCollection", () => ({
  useActiveCollection: () => ({ activeCollectionId: null, setActiveCollectionId: vi.fn() }),
}));
vi.mock("@/api/collections", () => ({
  collectionsApi: { getAll: vi.fn(), create: vi.fn(), addItem: vi.fn(), removeItem: vi.fn(), bulkAddItems: vi.fn() },
}));
vi.mock("@/api/items", () => ({ itemsApi: { getById: vi.fn() } }));

describe("ItemCollectionsModal refused create (AC 17.8)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(collectionsApi.getAll).mockResolvedValue({ collections: [] } as never);
    vi.mocked(itemsApi.getById).mockResolvedValue({ collections: [] } as never);
    vi.mocked(collectionsApi.create).mockRejectedValue(refusal("Daily collection limit reached."));
  });

  it("shows the server message, keeps the name and clears the message after closing", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const modal = (isOpen: boolean) => (
      <QueryClientProvider client={queryClient}>
        <ItemCollectionsModal isOpen={isOpen} onClose={() => {}} itemId="item-1" />
      </QueryClientProvider>
    );
    const user = userEvent.setup({ delay: null });
    const view = render(modal(true));
    const input = await screen.findByPlaceholderText("Enter collection name");

    await user.type(input, "Keep me{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("Daily collection limit reached.");
    expect(input).toHaveValue("Keep me");
    expect(collectionsApi.create).toHaveBeenCalledTimes(1);
    expect(collectionsApi.addItem).not.toHaveBeenCalled();

    view.rerender(modal(false));
    view.rerender(modal(true));
    await screen.findByPlaceholderText("Enter collection name");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("ItemCollectionsModal blocked add (#944)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(collectionsApi.getAll).mockResolvedValue({ collections: [{ id: "col-1", name: "Shared" }] } as never);
    vi.mocked(itemsApi.getById).mockResolvedValue({ question: "Which one?", collections: [] } as never);
    vi.mocked(collectionsApi.addItem).mockRejectedValue(blockedRefusal());
    vi.mocked(collectionsApi.bulkAddItems).mockRejectedValue(blockedRefusal());
  });

  it.each([
    ["one question", { itemId: "item-1" }],
    ["several questions", { itemIds: ["item-1", "item-2"] }],
  ])("names the failing question and leaves the box unticked for %s, until closed", async (_, props) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const modal = (isOpen: boolean) => (
      <QueryClientProvider client={queryClient}>
        <ItemCollectionsModal isOpen={isOpen} onClose={() => {}} {...props} />
      </QueryClientProvider>
    );
    const user = userEvent.setup({ delay: null });
    const view = render(modal(true));

    await user.click(await screen.findByRole("checkbox", { name: "Shared" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Blocked language found.");
    expect(await screen.findByRole("link", { name: "Which one?" })).toHaveAttribute("href", "/items/item-1/edit");
    expect(screen.getByRole("checkbox", { name: "Shared" })).not.toBeChecked();

    view.rerender(modal(false));
    view.rerender(modal(true));
    await screen.findByRole("checkbox", { name: "Shared" });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
