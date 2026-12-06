import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, type AxiosResponse } from "axios";
import { GamesStartupSection } from "./GamesStartupSection";
import { gamesApi } from "@/api/games";
import { collectionsApi } from "@/api/collections";
import type { AdminGamesStartupResponse, CollectionDiscoverItem } from "@/types/api";

vi.mock("@/api/games", () => ({ gamesApi: { getAdminStartup: vi.fn(), setAdminStartup: vi.fn() } }));
vi.mock("@/api/collections", () => ({ collectionsApi: { discover: vi.fn() } }));

const NONE: AdminGamesStartupResponse = { collectionId: null, name: null, itemCount: 0, isPublic: false };
const SELECTED: AdminGamesStartupResponse = { collectionId: "c-1", name: "Fun Facts", itemCount: 12, isPublic: true };

function discoverItem(id: string, name: string, itemCount: number): CollectionDiscoverItem {
  return { id, name, itemCount, createdBy: "admin", createdAt: "2026-12-01T00:00:00Z", isBookmarked: false };
}

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GamesStartupSection />
    </QueryClientProvider>,
  );
}

function badRequest(detail?: string): AxiosError {
  const response = { status: 400, data: detail ? { detail } : {}, statusText: "Bad Request", headers: {}, config: {} } as AxiosResponse;
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, response);
}

describe("GamesStartupSection (#1013)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(gamesApi.getAdminStartup).mockResolvedValue(NONE);
    vi.mocked(collectionsApi.discover).mockResolvedValue({
      items: [discoverItem("c-1", "Fun Facts", 12), discoverItem("c-2", "Tiny", 2)],
      totalCount: 2,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the None state and asks for a search before listing collections", async () => {
    renderSection();
    expect(screen.getByRole("region", { name: "Games startup" })).toBeInTheDocument();
    expect(await screen.findByText("None. First-time visitors get all topics.")).toBeInTheDocument();
    expect(screen.getByText("Type to search collections.")).toBeInTheDocument();
    expect(collectionsApi.discover).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Set as Games startup" })).toBeDisabled();
  });

  it("searches public collections, disables ones with too few items, and saves after confirming", async () => {
    vi.mocked(gamesApi.setAdminStartup).mockResolvedValue(SELECTED);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSection();
    fireEvent.change(screen.getByLabelText("Search public collections"), { target: { value: "fun" } });
    const group = await screen.findByRole("radiogroup", { name: "Public collections" });
    expect(collectionsApi.discover).toHaveBeenCalledWith({ q: "fun", pageSize: 30 });
    expect(within(group).getByRole("radio", { name: /Tiny/ })).toBeDisabled();
    expect(within(group).getByText("Too few items for games")).toBeInTheDocument();
    expect(within(group).getByText("12 items")).toBeInTheDocument();

    fireEvent.click(within(group).getByRole("radio", { name: /Fun Facts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Set as Games startup" }));
    expect(confirm).toHaveBeenCalledWith('First-time Games visitors will play "Fun Facts". Continue?');
    await waitFor(() => expect(gamesApi.setAdminStartup).toHaveBeenCalledWith("c-1"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Games startup saved."));
    expect(screen.getByRole("link", { name: "Preview" })).toHaveAttribute("target", "_blank");
  });

  it("does not save when the confirm is cancelled", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderSection();
    fireEvent.change(screen.getByLabelText("Search public collections"), { target: { value: "fun" } });
    fireEvent.click(await screen.findByRole("radio", { name: /Fun Facts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Set as Games startup" }));
    expect(gamesApi.setAdminStartup).not.toHaveBeenCalled();
  });

  it("clears after confirming, announces it and moves focus to the search input", async () => {
    vi.mocked(gamesApi.getAdminStartup).mockResolvedValue(SELECTED);
    vi.mocked(gamesApi.setAdminStartup).mockResolvedValue(NONE);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSection();
    expect(await screen.findByText("Fun Facts")).toBeInTheDocument();
    expect(screen.getByText("12 items")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(confirm).toHaveBeenCalledWith('Stop using "Fun Facts"? First-time visitors will get all topics.');
    await waitFor(() => expect(gamesApi.setAdminStartup).toHaveBeenCalledWith(null));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Games startup cleared."));
    expect(screen.getByText("None. First-time visitors get all topics.")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText("Search public collections"));
  });

  it("warns when the selection is now private or has too few items", async () => {
    vi.mocked(gamesApi.getAdminStartup).mockResolvedValue({ ...SELECTED, isPublic: false });
    const first = renderSection();
    expect(await screen.findByText("This collection is now private. Visitors get all topics until you pick another.")).toBeInTheDocument();
    first.unmount();

    vi.mocked(gamesApi.getAdminStartup).mockResolvedValue({ ...SELECTED, itemCount: 2 });
    renderSection();
    expect(await screen.findByText("Only 2 items. Games need at least 3. Visitors get all topics.")).toBeInTheDocument();
  });

  it("shows a load error with Retry", async () => {
    vi.mocked(gamesApi.getAdminStartup).mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(NONE);
    renderSection();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the Games startup setting.");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("None. First-time visitors get all topics.")).toBeInTheDocument();
  });

  it("shows No matching public collections for an empty result", async () => {
    vi.mocked(collectionsApi.discover).mockResolvedValue({ items: [], totalCount: 0 });
    renderSection();
    fireEvent.change(screen.getByLabelText("Search public collections"), { target: { value: "zzz" } });
    expect(await screen.findByText("No matching public collections.")).toBeInTheDocument();
  });

  it.each([
    ["the server message", "Collection is private.", "Collection is private."],
    ["a fallback message", undefined, "That collection is no longer public."],
  ])("announces a 400 with %s in an alert", async (_label, detail, expected) => {
    vi.mocked(gamesApi.setAdminStartup).mockRejectedValue(badRequest(detail));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSection();
    fireEvent.change(screen.getByLabelText("Search public collections"), { target: { value: "fun" } });
    fireEvent.click(await screen.findByRole("radio", { name: /Fun Facts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Set as Games startup" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
  });
});
