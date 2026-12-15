import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { starterApi } from "@/api/starter";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import { addPendingDailyCompletion, recordLocalDailyCompletion, utcToday } from "./localLearningState";
import { useStreak } from "./useStreak";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, isLoading: false, userId: null as string | null } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("@/api/starter", () => ({ starterApi: { getStreak: vi.fn() } }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function dayOffset(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

describe("useStreak (#1111)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installMemoryLocalStorage();
    auth.value = { isAuthenticated: false, isLoading: false, userId: null };
  });

  it("AC6 a guest reads the ledger: consecutive days ending today", () => {
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    recordLocalDailyCompletion({ date: dayOffset(-1), correct: 3, total: 5 });
    const { result } = renderHook(() => useStreak(), { wrapper });
    expect(result.current).toEqual({ streak: 2, playedToday: true, source: "ledger" });
    expect(starterApi.getStreak).not.toHaveBeenCalled();
  });

  it("AC4 a ledger that ends yesterday keeps the streak and dims today", () => {
    recordLocalDailyCompletion({ date: dayOffset(-1), correct: 3, total: 5 });
    const { result } = renderHook(() => useStreak(), { wrapper });
    expect(result.current).toEqual({ streak: 1, playedToday: false, source: "ledger" });
  });

  it("AC6 a signed-in user reads the account streak", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 4, completedToday: true });
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("server"));
    expect(result.current).toEqual({ streak: 4, playedToday: true, source: "server" });
  });

  it("AC9 today counts when this account's unsaved completion says so, adding the day to the account streak", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    addPendingDailyCompletion("u1", utcToday());
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 2, completedToday: false });
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("server"));
    expect(result.current).toEqual({ streak: 3, playedToday: true, source: "server" });
  });

  it("AC12 a 404 or failure falls back to the ledger", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    vi.mocked(starterApi.getStreak).mockResolvedValue(null);
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("ledger"));
    expect(result.current).toEqual({ streak: 1, playedToday: true, source: "ledger" });
  });

  it("another account's pending completion on the same browser does not count for this account", async () => {
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    addPendingDailyCompletion("accountA", utcToday());
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 2, completedToday: false });

    auth.value = { isAuthenticated: true, isLoading: false, userId: "accountB" };
    const b = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(b.result.current.source).toBe("server"));
    expect(b.result.current).toEqual({ streak: 2, playedToday: false, source: "server" });

    auth.value = { isAuthenticated: true, isLoading: false, userId: "accountA" };
    const a = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(a.result.current.source).toBe("server"));
    expect(a.result.current).toEqual({ streak: 3, playedToday: true, source: "server" });
  });

  it("a shared ledger with today but no marker does not count for a signed-in account", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 2, completedToday: false });
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("server"));
    expect(result.current).toEqual({ streak: 2, playedToday: false, source: "server" });
  });

  it("a marker for an earlier date does not count", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    addPendingDailyCompletion("u1", dayOffset(-1));
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 2, completedToday: false });
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("server"));
    expect(result.current).toEqual({ streak: 2, playedToday: false, source: "server" });
  });

  it("AC 3.13.22 (#1113) past Daily completions in the guest ledger still count towards the streak after the Daily quiz was retired", () => {
    // Written by the retired /daily page under the unchanged `quizymode.daily.v1` key (no reset, no migration).
    window.localStorage.setItem(
      "quizymode.daily.v1",
      JSON.stringify({
        version: 1,
        completions: [
          { date: dayOffset(-1), correct: 4, total: 5 },
          { date: dayOffset(-2), correct: 5, total: 5 },
          { date: dayOffset(-3), correct: 2, total: 5 },
        ],
      }),
    );
    const { result } = renderHook(() => useStreak(), { wrapper });
    expect(result.current).toEqual({ streak: 3, playedToday: false, source: "ledger" });
  });

  it("AC 3.13.22 (#1113) a /start completion today extends a streak built from past Daily completions", () => {
    window.localStorage.setItem(
      "quizymode.daily.v1",
      JSON.stringify({ version: 1, completions: [{ date: dayOffset(-1), correct: 4, total: 5 }, { date: dayOffset(-2), correct: 5, total: 5 }] }),
    );
    recordLocalDailyCompletion({ date: utcToday(), correct: 3, total: 5 });
    const { result } = renderHook(() => useStreak(), { wrapper });
    expect(result.current).toEqual({ streak: 3, playedToday: true, source: "ledger" });
  });

  it("AC 3.13.22 (#1113) server rows written by the retired Daily quiz still count: the account streak is used as returned", async () => {
    auth.value = { isAuthenticated: true, isLoading: false, userId: "u1" };
    vi.mocked(starterApi.getStreak).mockResolvedValue({ streak: 6, completedToday: false });
    const { result } = renderHook(() => useStreak(), { wrapper });
    await waitFor(() => expect(result.current.source).toBe("server"));
    expect(result.current).toEqual({ streak: 6, playedToday: false, source: "server" });
  });
});
