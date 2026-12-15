import { beforeEach, describe, expect, it } from "vitest";
import {
  STARTER_RUN_STORAGE_KEY,
  clearStoredStarterRun,
  readStoredStarterRun,
  writeStoredStarterRun,
} from "./starterRunStorage";

import { starterItems } from "./starterTestUtils";

const ITEMS = starterItems();

describe("starterRunStorage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("round-trips the nonce and the five questions in order", () => {
    writeStoredStarterRun({ nonce: "n-1", items: ITEMS });
    expect(readStoredStarterRun()).toEqual({ nonce: "n-1", items: ITEMS, repeat: false });
  });

  it("clears the saved run", () => {
    writeStoredStarterRun({ nonce: "n-1", items: ITEMS });
    clearStoredStarterRun();
    expect(readStoredStarterRun()).toBeNull();
  });

  it.each([
    ["missing", null],
    ["not JSON", "{oops"],
    ["old version", JSON.stringify({ version: 2, nonce: "n", entries: ITEMS.map((item) => ({ item, world: "flags", wowLine: "" })) })],
    ["no nonce", JSON.stringify({ version: 3, items: ITEMS })],
    ["four questions", JSON.stringify({ version: 3, nonce: "n", items: ITEMS.slice(0, 4) })],
    ["repeated question", JSON.stringify({ version: 3, nonce: "n", items: [ITEMS[0], ...ITEMS.slice(0, 4)] })],
    ["broken question", JSON.stringify({ version: 3, nonce: "n", items: [{}, ...ITEMS.slice(1)] })],
    ["oversized", JSON.stringify({ version: 3, nonce: "n", items: ITEMS, pad: "x".repeat(70000) })],
  ])("AC 18.3.2 treats a %s saved run as missing", (_label, raw) => {
    if (raw !== null) window.sessionStorage.setItem(STARTER_RUN_STORAGE_KEY, raw);
    expect(readStoredStarterRun()).toBeNull();
  });
});
