import { describe, expect, it } from "vitest";
import { cycleOrder, openingOrder } from "./deckCycle";

const ids = ["a", "b", "c", "d", "e"];

describe("cycleOrder", () => {
  it("contains every id exactly once and is deterministic", () => {
    const order = cycleOrder(ids, "run", 0, null);
    expect([...order].sort()).toEqual(ids);
    expect(cycleOrder(ids, "run", 0, null)).toEqual(order);
  });

  it("never starts a cycle with the previous last id", () => {
    for (let cycle = 0; cycle < 50; cycle += 1) {
      for (const last of ids) {
        const order = cycleOrder(ids, "run", cycle, last);
        expect(order[0]).not.toBe(last);
        expect([...order].sort()).toEqual(ids);
      }
    }
  });

  it("handles a single-item pool", () => {
    expect(cycleOrder(["only"], "run", 3, "only")).toEqual(["only"]);
  });
});

describe("openingOrder (AC 3.20.47)", () => {
  const deck = Array.from({ length: 12 }, (_, i) => `id-${i + 1}`);

  it("AC 3.20.52 returns exactly the cycle-0 order when there are no picks", () => {
    for (const runId of ["r1", "r2", "r3"]) {
      expect(openingOrder(deck, runId, [])).toEqual(cycleOrder(deck, runId, 0, null));
    }
  });

  it("puts the picks first, then the rest, each id once", () => {
    const picks = ["id-9", "id-2", "id-5"];
    const order = openingOrder(deck, "run", picks);
    expect(order.slice(0, 3)).toEqual(picks);
    expect([...order].sort()).toEqual([...deck].sort());
    expect(order.slice(3)).toEqual(cycleOrder(deck.filter((id) => !picks.includes(id)), "run", 0, null));
  });

  it("is reproducible for the same run id and ignores picks outside the deck or repeated", () => {
    const order = openingOrder(deck, "run", ["id-4", "missing", "id-4"]);
    expect(order[0]).toBe("id-4");
    expect(order).toHaveLength(deck.length);
    expect(openingOrder(deck, "run", ["id-4", "missing", "id-4"])).toEqual(order);
    expect(openingOrder(deck, "run", ["missing"])).toEqual(cycleOrder(deck, "run", 0, null));
  });
});
