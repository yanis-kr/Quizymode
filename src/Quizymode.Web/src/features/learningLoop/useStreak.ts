import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { starterApi } from "@/api/starter";
import { useAuth } from "@/contexts/AuthContext";
import { useLocalVersion } from "@/features/interests/useInterests";
import { computeStreak, clearPendingDailyCompletion, hasPendingDailyCompletion, readDailyCompletions, utcToday } from "./localLearningState";
import { DAILY_STREAK_QUERY_KEY } from "./dailyQuizQueryKey";

export interface StreakState {
  streak: number;
  /** Whether today's (UTC) quiz is counted, by the account or by this browser's ledger. */
  playedToday: boolean;
  /** "server": the account answered; "ledger": this browser only (guests, or the API has no streak route or failed); "loading". */
  source: "server" | "ledger" | "loading";
}

/**
 * The one current quiz streak (#1111): the header, the /start results and /progress all read it.
 * Guests: the browser-local ledger. Signed in: the account streak, and today counts when either the account or the
 * account's own unsaved completion on this browser says so (a save that is still retrying or failed must not hide today on this browser). When
 * GET /daily-questions/streak answers 404 or fails, the ledger stands in without an error.
 */
export function useStreak(): StreakState {
  const { isAuthenticated, isLoading, userId } = useAuth();
  const signedIn = isAuthenticated && !isLoading;
  useLocalVersion();
  const query = useQuery({
    queryKey: [...DAILY_STREAK_QUERY_KEY, userId ?? "unknown"],
    queryFn: () => starterApi.getStreak(),
    enabled: signedIn,
    retry: false,
    staleTime: 60 * 1000,
  });
  const today = utcToday();
  // Only an answer fetched today can confirm today: a cached answer from before the UTC day change must not clear the marker.
  const serverCountsToday =
    signedIn &&
    query.status === "success" &&
    query.data?.completedToday === true &&
    utcToday(new Date(query.dataUpdatedAt)) === today;
  useEffect(() => {
    // Once the account itself counts today the unsaved marker has nothing left to add.
    if (serverCountsToday) clearPendingDailyCompletion(userId, today);
  }, [serverCountsToday, userId, today]);
  const dates = readDailyCompletions().map((entry) => entry.date);
  const ledgerToday = dates.includes(today);
  const ledger: StreakState = { streak: computeStreak(dates, today), playedToday: ledgerToday, source: "ledger" };
  if (!signedIn) return ledger;
  if (query.isLoading) return { streak: 0, playedToday: false, source: "loading" };
  const server = query.data;
  if (!server) return ledger;
  // The ledger is shared by every account on this browser, so only this account's unsaved completion counts.
  const pendingToday = hasPendingDailyCompletion(userId, today);
  return {
    streak: server.streak + (pendingToday && !server.completedToday ? 1 : 0),
    playedToday: server.completedToday || pendingToday,
    source: "server",
  };
}
