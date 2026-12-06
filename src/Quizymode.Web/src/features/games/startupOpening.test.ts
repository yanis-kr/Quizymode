import { describe, expect, it } from "vitest";
import type { ItemResponse } from "@/types/api";
import { STARTUP_OPENING_SIZE, buildStartupOpening } from "./startupOpening";

function makeItem(id: string, category: string, keywords: string[] = []): ItemResponse {
  return {
    id,
    category,
    isPrivate: false,
    question: `Question ${id}?`,
    correctAnswer: `right-${id}`,
    incorrectAnswers: [`wrong-${id}`],
    explanation: "",
    createdAt: "2026-03-22T00:00:00Z",
    keywords: keywords.map((name) => ({ id: name, name, isPrivate: false })),
    collections: [],
  };
}

const geo = ["g1", "g2", "g3"].map((id, i) => makeItem(id, i === 0 ? "Geography" : "geography", ["flags"]));
const funny = ["f1", "f2"].map((id) => makeItem(id, "languages", ["english", "idioms", "Funny"]));
const aha = ["a1", "a2"].map((id) => makeItem(id, "trivia", ["AHA-moments"]));
const others = Array.from({ length: 10 }, (_, i) => makeItem(`o${i + 1}`, "science"));
const pool: ItemResponse[] = [...geo, ...funny, ...aha, ...others];

const isGeo = (id: string) => geo.some((item) => item.id === id);
const isFunny = (id: string) => funny.some((item) => item.id === id);
const isAha = (id: string) => aha.some((item) => item.id === id);

describe("buildStartupOpening (AC 3.20.47-3.20.49)", () => {
  it("AC 3.20.47 picks five distinct ids with at least one geography, one funny and one aha item", () => {
    for (let i = 0; i < 30; i += 1) {
      const ids = buildStartupOpening(pool, `run-${i}`);
      expect(ids).toHaveLength(STARTUP_OPENING_SIZE);
      expect(new Set(ids).size).toBe(STARTUP_OPENING_SIZE);
      expect(ids.some(isGeo)).toBe(true);
      expect(ids.some(isFunny)).toBe(true);
      expect(ids.some(isAha)).toBe(true);
    }
  });

  it("AC 3.20.48 reproduces the same five for a run id (whatever the pool order) and differs across run ids", () => {
    const first = buildStartupOpening(pool, "run-7");
    expect(buildStartupOpening(pool, "run-7")).toEqual(first);
    expect(buildStartupOpening([...pool].reverse(), "run-7")).toEqual(first);
    const sets = new Set(Array.from({ length: 30 }, (_, i) => buildStartupOpening(pool, `run-${i}`).join(",")));
    expect(sets.size).toBeGreaterThan(10);
    const firstCards = new Set(Array.from({ length: 30 }, (_, i) => buildStartupOpening(pool, `run-${i}`)[0]));
    expect(firstCards.size).toBeGreaterThan(3);
  });

  it("AC 3.20.49 fills a missing type with another question and still returns five", () => {
    const noAha = pool.filter((item) => !isAha(item.id));
    const ids = buildStartupOpening(noAha, "run-1");
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids.some(isGeo)).toBe(true);
    expect(ids.some(isFunny)).toBe(true);
    const onlyOthers = buildStartupOpening(others, "run-1");
    expect(onlyOthers).toHaveLength(5);
    expect(new Set(onlyOthers).size).toBe(5);
  });

  it("never takes one item for two types", () => {
    const both = makeItem("x1", "geography", ["funny"]);
    const ids = buildStartupOpening([both, ...others.slice(0, 2)], "run-1");
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });

  it("uses what exists when the pool is under five, and returns nothing for an empty pool", () => {
    expect([...buildStartupOpening([geo[0], funny[0]], "run-1")].sort()).toEqual(["f1", "g1"]);
    expect(buildStartupOpening([], "run-1")).toEqual([]);
  });

  it("AC 3.20.50 count 3 gives one of each type; count 6 gives the five plus one more", () => {
    for (let i = 0; i < 20; i += 1) {
      const three = buildStartupOpening(pool, `run-${i}`, 3);
      expect(three).toHaveLength(3);
      expect([three.filter(isGeo).length, three.filter(isFunny).length, three.filter(isAha).length]).toEqual([1, 1, 1]);
      const five = buildStartupOpening(pool, `run-${i}`, 5);
      const six = buildStartupOpening(pool, `run-${i}`, 6);
      expect(new Set(six).size).toBe(6);
      expect(five.every((id) => six.includes(id))).toBe(true);
    }
  });
});
