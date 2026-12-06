import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { GameTopicsBar } from "./GameTopicsBar";
import type { GameScope } from "./gameScope";
import type { GameTopicResolution } from "./gameTopicResolution";

const C1 = "77777777-7777-4777-8777-777777777777";
const C2 = "88888888-8888-4888-8888-888888888888";

function renderBar(scope: GameScope, resolution: GameTopicResolution, unavailable: string[] = [], collectionNames?: Record<string, string | null>) {
  render(<MemoryRouter initialEntries={["/games/survival"]}><GameTopicsBar scope={scope} resolution={resolution} unavailable={unavailable} collectionNames={collectionNames} /></MemoryRouter>);
}

describe("GameTopicsBar label (#1018)", () => {
  afterEach(() => cleanup());

  it("shows My topics with saved topics only", () => {
    renderBar({ kind: "topics", topics: ["science", "history"] }, { mode: "topics", topics: ["science", "history"] });
    expect(screen.getByText("My topics: Science, History")).toBeTruthy();
    expect(screen.queryByText(/My favorites/)).toBeNull();
  });

  it("shows My favorites with topic labels then collection names from the roster", () => {
    renderBar(
      { kind: "favorites", topics: ["science"], collectionIds: [C1, C2] },
      { mode: "favorites", topics: ["science"], collectionIds: [C1, C2] },
      [],
      { [C1]: "Capitals", [C2]: "Rivers" },
    );
    expect(screen.getByText("My favorites: Science, Capitals, Rivers")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change topics" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All topics" }).getAttribute("href")).toBe("/games/survival?all=1");
  });

  it("uses a generic Collection label while names are unknown and reports a collection it cannot open", () => {
    renderBar({ kind: "favorites", topics: [], collectionIds: [C1] }, { mode: "favorites", topics: [], collectionIds: [C1] });
    expect(screen.getByText("My favorites: Collection")).toBeTruthy();
    cleanup();
    renderBar(
      { kind: "favorites", topics: ["science"], collectionIds: [C1] },
      { mode: "favorites", topics: ["science"], collectionIds: [C1] },
      [C1],
      { [C1]: null },
    );
    expect(screen.getByRole("status").textContent).toBe(
      "No playable questions in: a collection you cannot open. Other selected topics are still available.",
    );
  });
});
