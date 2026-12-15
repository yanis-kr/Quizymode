import { beforeEach, describe, expect, it } from "vitest";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { clearTokens } from "@/utils/tokenStorage";
import { GUEST_HISTORY_STORAGE_KEY, clearGuestHistory } from "@/features/guestHistory/guestHistoryStorage";
import {
  STARTER_HISTORY_MAX,
  STARTER_HISTORY_MAX_AGE_MS,
  STARTER_HISTORY_STORAGE_KEY as KEY,
  STARTER_HISTORY_V1_STORAGE_KEY as V1_KEY,
  markStarterSeen,
  readStarterHistory,
  recordStarterAnswer,
} from "./starterHistory";
import { guid } from "./starterTestUtils";

const ids = (list: { id: string }[]): string[] => list.map((entry) => entry.id);
const DAY = 24 * 60 * 60 * 1000;

describe("starterHistory", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it("AC 3.0.29 starts empty and records seen ids oldest first, moving repeats to the end", () => {
    expect(readStarterHistory()).toEqual({ seen: [], answered: [] });
    markStarterSeen([guid(1), guid(2)]);
    markStarterSeen([guid(1)]);
    expect(ids(readStarterHistory().seen)).toEqual([guid(2), guid(1)]);
  });

  it("AC 3.0.29 correct adds to answered, wrong removes it, and neither touches seen", () => {
    markStarterSeen([guid(1), guid(2)]);
    recordStarterAnswer(guid(1), true);
    recordStarterAnswer(guid(2), true);
    expect(ids(readStarterHistory().answered)).toEqual([guid(1), guid(2)]);
    recordStarterAnswer(guid(1), false);
    const history = readStarterHistory();
    expect(ids(history.answered)).toEqual([guid(2)]);
    expect(ids(history.seen)).toEqual([guid(1), guid(2)]);
  });

  it("AC 3.0.29 a skipped question only joins seen", () => {
    markStarterSeen([guid(3)]);
    const history = readStarterHistory();
    expect(ids(history.seen)).toEqual([guid(3)]);
    expect(history.answered).toEqual([]);
  });

  it("AC 3.0.29 prunes entries older than 30 days and beyond 200 per list, independently", () => {
    const now = Date.now();
    const old = now - STARTER_HISTORY_MAX_AGE_MS - 1000;
    const seen = [{ id: guid(1), at: old }, { id: guid(2), at: now - DAY }];
    const answered = Array.from({ length: STARTER_HISTORY_MAX + 5 }, (_, n) => ({ id: guid(100 + n), at: now - DAY }));
    window.localStorage.setItem(KEY, JSON.stringify({ version: 2, seen, answered }));

    const history = readStarterHistory(now);
    expect(ids(history.seen)).toEqual([guid(2)]);
    expect(history.answered).toHaveLength(STARTER_HISTORY_MAX);
    expect(history.answered[0]!.id).toBe(guid(105));
    expect(history.answered[STARTER_HISTORY_MAX - 1]!.id).toBe(guid(100 + STARTER_HISTORY_MAX + 4));
  });

  it("AC 3.0.29 migrates v1 once, then ignores later v1 writes", () => {
    window.localStorage.setItem(V1_KEY, JSON.stringify({ version: 1, seen: [guid(1), guid(2)] }));
    expect(ids(readStarterHistory().seen)).toEqual([guid(1), guid(2)]);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toMatchObject({ version: 2 });

    window.localStorage.setItem(V1_KEY, JSON.stringify({ version: 1, seen: [guid(9)] }));
    expect(ids(readStarterHistory().seen)).toEqual([guid(1), guid(2)]);
  });

  it("AC 3.0.29 does not re-migrate after a v2 document exists, even an empty one", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ version: 2, seen: [], answered: [] }));
    window.localStorage.setItem(V1_KEY, JSON.stringify({ version: 1, seen: [guid(1)] }));
    expect(readStarterHistory()).toEqual({ seen: [], answered: [] });
  });

  it("AC 3.0.29 reads corrupt, wrong-version and oversized data as empty", () => {
    for (const raw of ["not json", "{}", JSON.stringify({ version: 3, seen: [], answered: [] }), "x".repeat(40000)]) {
      window.localStorage.setItem(KEY, raw);
      expect(readStarterHistory()).toEqual({ seen: [], answered: [] });
    }
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ version: 2, seen: [{ id: guid(1), at: Date.now() }, { id: "nope", at: 1 }, 5], answered: "x" }),
    );
    expect(readStarterHistory()).toEqual({ seen: [], answered: [] });
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ version: 2, seen: [{ id: guid(1), at: Date.now() }, { id: "nope", at: 1 }, 5], answered: [] }),
    );
    expect(ids(readStarterHistory().seen)).toEqual([guid(1)]);
  });

  it("AC 3.0.29 never throws when storage is unavailable", () => {
    const original = window.localStorage;
    const denied = () => {
      throw new Error("denied");
    };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: { getItem: denied, setItem: denied, removeItem: denied },
    });
    try {
      expect(readStarterHistory()).toEqual({ seen: [], answered: [] });
      expect(markStarterSeen([guid(1)])).toBe(false);
      expect(recordStarterAnswer(guid(1), true)).toBe(false);
    } finally {
      Object.defineProperty(window, "localStorage", { configurable: true, value: original });
    }
  });

  it("AC 3.0.17 Clear guest history removes quizymode.starter.v2, and sign-out does not", () => {
    markStarterSeen([guid(1)]);
    window.localStorage.setItem(GUEST_HISTORY_STORAGE_KEY, "{}");
    clearTokens();
    expect(window.localStorage.getItem(KEY)).not.toBeNull();

    clearGuestHistory();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(window.localStorage.getItem(GUEST_HISTORY_STORAGE_KEY)).toBeNull();
  });
});
