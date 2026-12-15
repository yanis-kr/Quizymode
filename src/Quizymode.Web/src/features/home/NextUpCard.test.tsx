import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { recordLocalDailyCompletion, utcToday } from "@/features/learningLoop/localLearningState";
import { renderWithProviders } from "@/features/learningLoop/learningLoopTestUtils";
import { NextUpCard } from "./NextUpCard";
import type { NextUpChoice } from "./nextUp";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false, userId: null }) }));

const topic = { source: { kind: "global" as const, filterKeywords: [] as string[] }, mode: "quiz" as const };
const choices: NextUpChoice[] = [
  { kind: "review", count: 2, signedIn: false },
  { kind: "resume", path: "/quiz/x/item", label: "X" },
  { kind: "topic", ...topic },
];

function startLinks(): HTMLElement[] {
  return screen.getAllByRole("link").filter((link) => link.getAttribute("href") === "/start");
}

describe("NextUpCard /start link (#1113)", () => {
  beforeEach(() => installMemoryLocalStorage());

  it.each(choices)("$kind choice: one Play a 5-question quiz link before today is counted", (choice) => {
    renderWithProviders(<NextUpCard choice={choice} />);
    const links = startLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Play a 5-question quiz");
  });

  it.each(choices)("$kind choice: one Play another 5 link once today is counted, with the state line", (choice) => {
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    renderWithProviders(<NextUpCard choice={choice} />);
    const links = startLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Play another 5");
    expect(screen.getByTestId("next-up-today")).toHaveTextContent("Done today · 1-day streak.");
  });

  it.each([false, true])("start choice (playedToday %s): exactly one /start link", (playedToday) => {
    if (playedToday) recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    renderWithProviders(<NextUpCard choice={{ kind: "start", playedToday }} />);
    const links = startLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent(playedToday ? "Play another 5" : "Play a 5-question quiz");
  });
});
