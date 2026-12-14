import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ItemResponse } from "@/types/api";
import { ForeignPhraseText } from "@/components/ForeignPhraseText";
import { ShowAnswersToggle } from "@/components/ShowAnswersToggle";
import { LearnQuestion } from "@/components/study/LearnQuestion";
import { QuizRenderer } from "@/components/study/QuizRenderer";
import { TestTimer } from "@/features/items/quiz/test/TestTimer";
import { DailyCountdown } from "@/features/learningLoop/DailyCountdown";
import { SurvivalQuestion } from "@/features/games/survival/SurvivalQuestion";
import { SwipeCard } from "@/features/games/swipeBlitz/SwipeCard";
import { simulateTranslation, visibleText } from "./simulateTranslation";

// #1090: each case translates the rendered DOM, then re-renders with new data as moving to the next item does.

function item(id: string, question: string, correct: string, wrong: string): ItemResponse {
  return {
    id,
    category: "Test",
    isPrivate: false,
    question,
    correctAnswer: correct,
    incorrectAnswers: [wrong],
    explanation: "",
    createdAt: "2026-01-01T00:00:00Z",
    keywords: [],
    collections: [],
  } as unknown as ItemResponse;
}

const first = item("1", "First question", "Alpha", "Bravo");
const second = item("2", "Second question", "Charlie", "Delta");

describe("rendering after browser translation", () => {
  it("shows and hides the Show answers check mark", () => {
    const { container, rerender } = render(<ShowAnswersToggle showAnswers={false} onToggle={() => {}} />);
    simulateTranslation(container);

    rerender(<ShowAnswersToggle showAnswers onToggle={() => {}} />);
    expect(visibleText(container)).toContain("✓");

    simulateTranslation(container);
    rerender(<ShowAnswersToggle showAnswers={false} onToggle={() => {}} />);
    expect(visibleText(container)).toBe("Show answers");
  });

  it.each([
    ["plain text", "Old text", "New text", false],
    ["a link", "Read https://example.com/old today", "Visit https://example.com/new tomorrow", true],
    ["a foreign phrase", "Say {{es|hola}} loudly", "Say {{es|adios}} softly", false],
  ])("replaces translated %s", (_name, before, after, linkify) => {
    const { container, rerender } = render(<ForeignPhraseText text={before} linkify={linkify} />);
    const fresh = render(<ForeignPhraseText text={after} linkify={linkify} />).container;
    simulateTranslation(container);

    rerender(<ForeignPhraseText text={after} linkify={linkify} />);

    expect(visibleText(container)).toBe(visibleText(fresh));
  });

  it("moves the quiz card to the next question and updates the score", () => {
    const card = (current: ItemResponse, total: number) => (
      <QuizRenderer
        item={current}
        options={[current.correctAnswer, ...current.incorrectAnswers]}
        selectedAnswer={null}
        showAnswer={false}
        onAnswerSelect={() => {}}
        stats={{ total, correct: total }}
      />
    );
    const { container, rerender } = render(card(first, 1));
    const root = container.firstElementChild;
    simulateTranslation(container);

    rerender(card(second, 2));
    expect(container.firstElementChild).not.toBe(root);

    const text = visibleText(container);
    expect(text).toContain("Second question");
    expect(text).toContain("Charlie");
    expect(text).toContain("Score: 2 / 2 correct");
    expect(text).not.toMatch(/First question|Alpha|Bravo/);
  });

  it("moves the Learn card to the next question", () => {
    const card = (current: ItemResponse) => (
      <LearnQuestion
        item={current}
        options={[current.correctAnswer, ...current.incorrectAnswers]}
        selectedAnswer={null}
        showAnswer={false}
        onAnswerSelect={() => {}}
      />
    );
    const { container, rerender } = render(card(first));
    const root = container.firstElementChild;
    simulateTranslation(container);

    rerender(card(second));
    expect(container.firstElementChild).not.toBe(root);

    const text = visibleText(container);
    expect(text).toContain("Second question");
    expect(text).toContain("Charlie");
    expect(text).not.toMatch(/First question|Alpha|Bravo/);
  });

  it("moves the Swipe Blitz card past a revealed miss and keeps the same focusable card", () => {
    const cardRef = createRef<HTMLDivElement>();
    const card = (question: string, shown: string, reveal: string | null) => (
      <SwipeCard cardRef={cardRef} question={question} shownAnswer={shown} revealAnswer={reveal} onSwipe={() => {}} />
    );
    const { container, rerender } = render(card("First question", "Bravo", null));
    const element = cardRef.current;
    const contents = element?.firstElementChild;
    simulateTranslation(container);

    rerender(card("First question", "Bravo", "Alpha"));
    expect(visibleText(container)).toContain("Alpha");
    simulateTranslation(container);
    rerender(card("Second question", "Delta", null));

    const text = visibleText(container);
    expect(text).toContain("Second question");
    expect(text).toContain("Delta");
    expect(text).not.toMatch(/First question|Alpha|Bravo/);
    expect(cardRef.current).toBe(element);
    expect(element?.firstElementChild).not.toBe(contents);
  });

  it("moves the Survival question to the next one", () => {
    const view = (question: string, options: string[], picked: string | null) => (
      <SurvivalQuestion
        question={question}
        options={options}
        correctAnswer={options[0]}
        picked={picked}
        onAnswer={() => {}}
        questionRef={createRef<HTMLParagraphElement>()}
      />
    );
    const { container, rerender } = render(view("First question", ["Alpha", "Bravo"], null));
    const root = container.firstElementChild;
    simulateTranslation(container);
    rerender(view("First question", ["Alpha", "Bravo"], "Bravo"));
    simulateTranslation(container);

    rerender(view("Second question", ["Charlie", "Delta"], null));

    const text = visibleText(container);
    expect(text).toContain("Second question");
    expect(text).not.toMatch(/First question|Alpha|Bravo|Wrong|Right answer/);
    expect(container.firstElementChild).not.toBe(root);
  });

  it("updates the Test run clock", () => {
    const { container, rerender } = render(<TestTimer remainingSec={600} />);
    const fresh = render(<TestTimer remainingSec={599} />).container;
    simulateTranslation(container);

    rerender(<TestTimer remainingSec={599} />);

    expect(visibleText(container)).toBe(visibleText(fresh));
  });

  it("updates the next daily quiz countdown", () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
    try {
      const { container } = render(<DailyCountdown quizDate="2026-12-01" variant="panel" onPlayToday={() => {}} />);
      const before = visibleText(container);
      simulateTranslation(container);

      act(() => {
        vi.advanceTimersByTime(3_600_000);
      });

      expect(visibleText(container)).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changes a typed answer from Incorrect to Correct on the same question", () => {
    const card = (correct: boolean) => (
      <QuizRenderer
        item={first}
        options={["Alpha", "Bravo"]}
        selectedAnswer={null}
        showAnswer
        onAnswerSelect={() => {}}
        stats={{ total: 1, correct: correct ? 1 : 0 }}
        typedAnswer={{
          isTypeable: true,
          enabled: true,
          onEnabledChange: () => {},
          result: { typed: "Alfa", correct, locked: false },
          onSubmit: () => {},
          onOverride: () => {},
          onContinue: () => {},
          continueLabel: "Next",
        }}
      />
    );
    const { container, rerender } = render(card(false));
    simulateTranslation(container);

    rerender(card(true));

    expect(visibleText(container)).toContain("Correct. Accepted answer: Alpha");
    expect(visibleText(container)).not.toContain("Incorrect.");
  });

  it("keeps keyboard focus on the quiz card when the question changes under the focused option", () => {
    const card = (current: ItemResponse) => (
      <QuizRenderer
        item={current}
        options={[current.correctAnswer, ...current.incorrectAnswers]}
        selectedAnswer={null}
        showAnswer={false}
        revealFeedback={false}
        onAnswerSelect={() => {}}
        stats={{ total: 0, correct: 0 }}
      />
    );
    const { rerender } = render(card(first));
    screen.getByRole("button", { name: /Alpha/ }).focus();

    rerender(card(second));

    expect(screen.getByRole("heading", { name: "Question" })).toHaveFocus();
  });
});
