import { cleanup, renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useListenAll } from "./useListenAll";
import { speakText, stopSpeaking } from "@/utils/speechSynthesis";

type FakeUtterance = { text: string; onend?: () => void; onerror?: () => void };

const spoken: FakeUtterance[] = [];


const items = [
  { id: "a", question: "Q1", correctAnswer: "A1" },
  { id: "b", question: "Q2", correctAnswer: "A2" },
];

function finishLastUtterance(): void {
  const last = spoken[spoken.length - 1];
  act(() => {
    last.onend?.();
  });
}

describe("useListenAll", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    spoken.length = 0;
    vi.stubGlobal("SpeechSynthesisUtterance", class { text: string; constructor(text: string) { this.text = text; } });
    vi.stubGlobal("speechSynthesis", {
      speak: (u: FakeUtterance) => spoken.push(u),
      cancel: vi.fn(),
    });
  });
  afterEach(() => {
    cleanup();
    stopSpeaking();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("speaks question and answer for every item when no predicate is given", () => {
    const { result } = renderHook(() => useListenAll(items));
    act(() => result.current.handleButton());
    expect(spoken.map((u) => u.text)).toEqual(["Q1"]);
    finishLastUtterance();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "A1"]);
  });

  it("speaks only the question when the answer is hidden and moves on to the next item", () => {
    const { result } = renderHook(() => useListenAll(items, (item) => item.id === "b"));
    act(() => result.current.handleButton());
    finishLastUtterance();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // The hidden answer A1 was skipped; after the short gap the next question plays.
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "Q2"]);

    finishLastUtterance();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // The revealed answer A2 is spoken.
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "Q2", "A2"]);
    expect(spoken.some((u) => u.text === "A1")).toBe(false);
  });

  it("hiding answers during the pause after the question skips that answer", () => {
    let audible = true;
    const { result, rerender } = renderHook(() => useListenAll(items, () => audible));
    act(() => result.current.handleButton());
    finishLastUtterance();
    // The question is done and the 2-second pause is running; the visitor turns Show answers off.
    audible = false;
    rerender();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken.some((u) => u.text === "A1")).toBe(false);
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "Q2"]);
  });
  it("AC 9.4.7 pause and resume ignore the old completion and restart the item", () => {
    const { result } = renderHook(() => useListenAll(items));
    act(() => result.current.handleButton());
    const old = spoken[0];
    act(() => result.current.handleButton());
    expect(result.current.listenState).toBe("paused");
    act(() => result.current.handleButton());
    act(() => { old.onend?.(); vi.advanceTimersByTime(3000); });
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "Q1"]);
  });

  it("AC 9.4.7 another speaker interrupts the answer timer", () => {
    const { result } = renderHook(() => useListenAll(items));
    act(() => result.current.handleButton());
    finishLastUtterance();
    act(() => { speakText("other"); vi.advanceTimersByTime(3000); });
    expect(result.current.listenState).toBe("idle");
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "other"]);
  });

  it("AC 9.4.7 an error stops advancement and leaves a usable retry", () => {
    const { result } = renderHook(() => useListenAll(items));
    act(() => result.current.handleButton());
    act(() => { spoken[0].onerror?.(); vi.advanceTimersByTime(5000); });
    expect(result.current.listenState).toBe("idle");
    expect(result.current.error).toMatch(/Try Listen All/);
    act(() => result.current.handleButton());
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "Q1"]);
    expect(result.current.error).toBeNull();
  });

  it("AC 9.4.7 scope changes and unmount cancel timers without canceling a newer speaker", () => {
    const { result, rerender, unmount } = renderHook(({ list }) => useListenAll(list), { initialProps: { list: items } });
    act(() => result.current.handleButton());
    finishLastUtterance();
    rerender({ list: [items[1]] });
    expect(result.current.listenState).toBe("idle");
    act(() => speakText("newer"));
    const cancel = vi.mocked(window.speechSynthesis.cancel);
    cancel.mockClear();
    unmount();
    act(() => vi.advanceTimersByTime(4000));
    expect(cancel).not.toHaveBeenCalled();
    expect(spoken.map((u) => u.text)).toEqual(["Q1", "newer"]);
  });

  it("AC 9.4.7 navigation changes cancel even when the displayed questions are unchanged", () => {
    const { result, rerender } = renderHook(({ scope }) => useListenAll(items, undefined, scope), { initialProps: { scope: "list" } });
    act(() => result.current.handleButton());
    finishLastUtterance();
    rerender({ scope: "topics" });
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current.listenState).toBe("idle");
    expect(spoken.map((u) => u.text)).toEqual(["Q1"]);
  });

  it("AC 9.4.7 replacing a paused list resets to its new first question", () => {
    const { result, rerender } = renderHook(({ list }) => useListenAll(list, () => false), {
      initialProps: { list: items },
    });
    act(() => result.current.handleButton());
    finishLastUtterance();
    act(() => vi.advanceTimersByTime(800));
    expect(result.current.currentIndex).toBe(1);
    act(() => result.current.handleButton());
    expect(result.current.listenState).toBe("paused");

    const updated = [
      { id: "new-a", question: "New first", correctAnswer: "New A1" },
      { id: "new-b", question: "New second", correctAnswer: "New A2" },
    ];
    rerender({ list: updated });
    expect(result.current.listenState).toBe("idle");
    expect(result.current.currentIndex).toBe(0);
    act(() => result.current.handleButton());
    expect(spoken.at(-1)?.text).toBe("New first");
  });

  it("AC 9.4.7 changing a paused navigation scope resets without canceling a newer owner", () => {
    const { result, rerender } = renderHook(({ scope }) => useListenAll(items, () => false, scope), {
      initialProps: { scope: "old" },
    });
    act(() => result.current.handleButton());
    finishLastUtterance();
    act(() => vi.advanceTimersByTime(800));
    act(() => result.current.handleButton());
    act(() => speakText("Newer speaker"));
    const cancel = vi.mocked(window.speechSynthesis.cancel);
    cancel.mockClear();

    rerender({ scope: "new" });
    expect(result.current.listenState).toBe("idle");
    expect(result.current.currentIndex).toBe(0);
    expect(cancel).not.toHaveBeenCalled();
    expect(spoken.at(-1)?.text).toBe("Newer speaker");
    act(() => result.current.handleButton());
    expect(spoken.at(-1)?.text).toBe("Q1");
  });

});
