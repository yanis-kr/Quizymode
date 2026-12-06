import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TopicEditorContext } from "@/features/interests/topicEditorContext";
import { writeLocalInterests } from "@/features/learningLoop/localLearningState";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { GameFinishCard } from "./GameFinishCard";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false, userId: null }) }));
vi.mock("@/api/learningLoop", () => ({ interestsApi: { get: vi.fn(), replace: vi.fn() } }));

function renderCard(startupMix: boolean, open = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TopicEditorContext.Provider value={{ open }}>
        <MemoryRouter>
          <GameFinishCard heading="Time's up" bigValue={7} statLine="7 correct" bestLine={null} isNewBest={false} hubPath="/games" onPlayAgain={() => {}} startupMix={startupMix} />
        </MemoryRouter>
      </TopicEditorContext.Provider>
    </QueryClientProvider>,
  );
  return open;
}

describe("GameFinishCard Make it yours (#1013)", () => {
  beforeEach(() => installMemoryLocalStorage());
  afterEach(() => cleanup());

  it("offers Choose topics and Favorite collections (to Browse collections, #1017) after a startup-collection game", () => {
    const open = renderCard(true);
    expect(screen.getByRole("heading", { name: "Make it yours" })).toBeInTheDocument();
    expect(screen.getByText("Like this mix? Pick your favorite topics.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Favorite collections" })).toHaveAttribute("href", "/collections");
    expect(screen.getByText("Open a collection and choose Add to favorites.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose topics" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("is hidden when the game was not in the startup state", () => {
    renderCard(false);
    expect(screen.queryByText("Make it yours")).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose topics" })).toBeNull();
  });

  it("is hidden when the visitor already has saved topics", () => {
    writeLocalInterests(["science"]);
    renderCard(true);
    expect(screen.queryByText("Make it yours")).toBeNull();
    expect(screen.queryByRole("link", { name: "Favorite collections" })).toBeNull();
  });
});
