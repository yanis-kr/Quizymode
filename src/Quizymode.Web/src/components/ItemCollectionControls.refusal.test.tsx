import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ItemCollectionControls } from "./ItemCollectionControls";
import { collectionsApi } from "@/api/collections";
import { refusal } from "@/test/refusal";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/useActiveCollection", () => ({
  useActiveCollection: () => ({ activeCollectionId: "col-1", activeCollection: { id: "col-1", name: "Shared" } }),
}));
vi.mock("@/api/collections", () => ({ collectionsApi: { addItem: vi.fn(), removeItem: vi.fn() } }));

describe("ItemCollectionControls refused add (#944)", () => {
  it("shows why, does not report the question as added and clears the message for the next question", async () => {
    vi.mocked(collectionsApi.addItem).mockRejectedValue(
      refusal("Blocked language found. Edit and try again: Comment.", 400, "Content.Blocked")
    );
    const onSuccess = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controls = (itemId: string) => (
      <QueryClientProvider client={client}>
        <ItemCollectionControls
          itemId={itemId}
          itemCollectionIds={new Set()}
          onOpenManageCollections={() => {}}
          onSuccess={onSuccess}
        />
      </QueryClientProvider>
    );
    const user = userEvent.setup({ delay: null });
    const view = render(controls("item-1"));

    await user.click(screen.getByTitle("Add to Shared"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Blocked language found.");
    expect(onSuccess).not.toHaveBeenCalled();
    view.rerender(controls("item-2"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
