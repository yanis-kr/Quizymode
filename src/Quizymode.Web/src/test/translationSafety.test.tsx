import { render } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import type { ItemResponse } from "@/types/api";
import { ForeignPhraseText } from "@/components/ForeignPhraseText";
import { ShowAnswersToggle } from "@/components/ShowAnswersToggle";
import { LearnQuestion } from "@/components/study/LearnQuestion";
import { QuizRenderer } from "@/components/study/QuizRenderer";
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
    simulateTranslation(container);

    rerender(card(second, 2));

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
    simulateTranslation(container);

    rerender(card(second));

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
    simulateTranslation(container);
    rerender(view("First question", ["Alpha", "Bravo"], "Bravo"));
    simulateTranslation(container);

    rerender(view("Second question", ["Charlie", "Delta"], null));

    const text = visibleText(container);
    expect(text).toContain("Second question");
    expect(text).not.toMatch(/First question|Alpha|Bravo|Wrong|Right answer/);
  });
});
