import { describe, expect, it } from "vitest";
import { chooseNextUp, todayStateLine, type NextUpInputs } from "./nextUp";

const topic = { source: { kind: "global" as const, filterKeywords: [] as string[] }, mode: "quiz" as const };
const all: NextUpInputs = {
  completedQuiz: true,
  signedIn: true,
  playedToday: false,
  reviewCount: 3,
  resume: { path: "/quiz/x/item", label: "X" },
  lastTopic: topic,
};

describe("chooseNextUp (AC 3.31.2)", () => {
  it("returns null without a completed quiz so Home keeps the first-visit hero", () => {
    expect(chooseNextUp({ ...all, completedQuiz: false })).toBeNull();
  });

  it("picks a 5-question quiz first while today is not counted, then review, then resume, then last topic, then start", () => {
    expect(chooseNextUp(all)).toEqual({ kind: "start", playedToday: false });
    expect(chooseNextUp({ ...all, playedToday: true })).toEqual({ kind: "review", count: 3, signedIn: true });
    expect(chooseNextUp({ ...all, playedToday: true, reviewCount: 0 })).toEqual({
      kind: "resume",
      path: "/quiz/x/item",
      label: "X",
    });
    expect(chooseNextUp({ ...all, playedToday: true, reviewCount: 0, resume: null })).toEqual({
      kind: "topic",
      ...topic,
    });
    expect(chooseNextUp({ ...all, playedToday: true, reviewCount: 0, resume: null, lastTopic: null })).toEqual({
      kind: "start",
      playedToday: true,
    });
  });

  it("skips sources that are unknown (null) instead of assuming", () => {
    expect(chooseNextUp({ ...all, playedToday: null, reviewCount: null })).toMatchObject({ kind: "resume" });
  });
});

describe("todayStateLine (#1113)", () => {
  it("is null until today is counted", () => {
    expect(todayStateLine(false, 4)).toBeNull();
  });

  it("names the streak once today is counted and has one", () => {
    expect(todayStateLine(true, 4)).toBe("Done today · 4-day streak. Come back tomorrow to keep it going.");
  });

  it("omits the streak without one", () => {
    expect(todayStateLine(true, 0)).toBe("Done today. Come back tomorrow to keep it going.");
  });
});
