import { beforeEach, describe, expect, it } from "vitest";
import {
  STARTER_RUN_STORAGE_KEY,
  clearStoredStarterRun,
  readStoredStarterRun,
  writeStoredStarterRun,
} from "./starterRunStorage";

import { poolEntry } from "./starterTestUtils";

const ENTRIES = [1, 2, 3, 4, 5].map((n) => poolEntry("space", n));

describe("starterRunStorage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("round-trips the nonce and the five questions in order", () => {
    writeStoredStarterRun({ nonce: "n-1", entries: ENTRIES });
    expect(readStoredStarterRun()).toEqual({ nonce: "n-1", entries: ENTRIES });
  });

  it("clears the saved run", () => {
    writeStoredStarterRun({ nonce: "n-1", entries: ENTRIES });
    clearStoredStarterRun();
    expect(readStoredStarterRun()).toBeNull();
  });

  it.each([
    ["missing", null],
    ["not JSON", "{oops"],
    ["old version", JSON.stringify({ version: 1, nonce: "n", itemIds: ["a", "b", "c", "d", "e"] })],
    ["no nonce", JSON.stringify({ version: 2, entries: ENTRIES })],
    ["four questions", JSON.stringify({ version: 2, nonce: "n", entries: ENTRIES.slice(0, 4) })],
    ["repeated question", JSON.stringify({ version: 2, nonce: "n", entries: [ENTRIES[0], ...ENTRIES.slice(0, 4)] })],
    ["broken question", JSON.stringify({ version: 2, nonce: "n", entries: [{ item: {} }, ...ENTRIES.slice(1)] })],
    ["oversized", JSON.stringify({ version: 2, nonce: "n", entries: ENTRIES, pad: "x".repeat(70000) })],
  ])("treats a %s saved run as missing", (_label, raw) => {
    if (raw !== null) window.sessionStorage.setItem(STARTER_RUN_STORAGE_KEY, raw);
    expect(readStoredStarterRun()).toBeNull();
  });
});
