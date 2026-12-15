import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SEO } from "@/components/SEO";
import { starterApi } from "@/api/starter";
import type { ItemResponse } from "@/types/api";
import { useAuth } from "@/contexts/AuthContext";
import { createAnalyticsId, trackEventOnce } from "@/features/analytics/analyticsEvents";
import { isGuestEligible, recordGuestCompletion } from "@/features/guestHistory/guestHistoryStorage";
import { recordAuthenticatedCompletion } from "@/features/studySessions/recordStudySession";
import { summarizeQuizRun, type QuizCompletionSnapshot, type QuizRunState } from "@/features/items/quiz/quizRun";
import { buildGlobalShare } from "@/features/items/quiz/resultShare";
import { addLocalReviewItems } from "@/features/learningLoop/localReviewList";
import { FixedSetQuiz } from "@/features/learningLoop/FixedSetQuiz";
import { DAILY_QUIZ_QUERY_KEY, DAILY_STREAK_QUERY_KEY } from "@/features/learningLoop/dailyQuizQueryKey";
import { addPendingDailyCompletion, clearPendingDailyCompletion, recordLocalDailyCompletion, utcToday } from "@/features/learningLoop/localLearningState";
import { saveStarterCompletion } from "./saveStarterCompletion";
import { StarterStreakStatus } from "./StarterStreakStatus";
import { historyIdSet, markStarterSeen, readStarterHistory, recordStarterAnswer } from "./starterHistory";
import { clearStoredStarterRun, readStoredStarterRun, writeStoredStarterRun, STARTER_RUN_SIZE, type StoredStarterRun } from "./starterRunStorage";
import { StarterEndCards } from "./StarterEndCards";

const STILL_LOADING_MS = 4000;
const GIVE_UP_MS = 8000;

/** Run history keeps no browsable source (the five questions are a random mix, AC 3.0.29): a non-GUID collection id has none. */
const STARTER_HISTORY_SCOPE = { kind: "collection", collectionId: "starter" } as const;

/**
 * /start (#462, #1083, AC 3.0.2): the five starter quiz questions, one per admin-managed slot, in slot order, with a
 * short "did you know" card after each answer and explore-next cards at the end. One request; when it fails or takes
 * over 8 seconds the visitor can retry or browse topics.
 */
const StarterQuizPage = () => {
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: isAuthLoading, userId } = useAuth();
  const identityKey = isAuthenticated ? `user:${userId ?? "unknown"}` : "guest";
  // A run saved in this tab (AC 3.0.32) is restored on mount, so a reload keeps the same five questions.
  const [storedRun] = useState<StoredStarterRun | null>(() => readStoredStarterRun());
  const [nonce, setNonce] = useState<string>(() => storedRun?.nonce ?? createAnalyticsId());
  // Both timers belong to one run, so a retry or a new run starts them again.
  const [slowNonce, setSlowNonce] = useState<string | null>(null);
  const [timedOutNonce, setTimedOutNonce] = useState<string | null>(null);

  // A restored run needs no request.
  const restored = storedRun && nonce === storedRun.nonce ? storedRun.items : null;
  const questionsQuery = useQuery({
    queryKey: ["starter-questions", "run", nonce],
    // The history is read at request time, so a new run avoids what the last one showed or got right (#1110).
    queryFn: async (): Promise<{ items: ItemResponse[]; repeat: boolean }> => {
      const history = readStarterHistory();
      const items = await starterApi.getQuestions({
        seen: history.seen.map((entry) => entry.id),
        answered: history.answered.map((entry) => entry.id),
      });
      // The notice is for a repeat set only: every one of the five was already in the history.
      const known = historyIdSet(history);
      return { items, repeat: items.length > 0 && items.every((item) => known.has(item.id.toLowerCase())) };
    },
    enabled: !restored,
    retry: 0,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // An answer that arrives after giving up is ignored, so the retry screen does not change under the visitor.
  const failed = !restored && (questionsQuery.isError || timedOutNonce === nonce);
  const run = restored ?? (failed ? null : questionsQuery.data?.items ?? null);
  const repeat = restored ? storedRun?.repeat === true : questionsQuery.data?.repeat === true;

  useEffect(() => {
    if (!run || run.length < STARTER_RUN_SIZE) return;
    writeStoredStarterRun({ nonce, items: run, repeat });
  }, [run, nonce, repeat]);

  const waiting = !run && !failed;
  useEffect(() => {
    if (!waiting) return;
    const slow = window.setTimeout(() => setSlowNonce(nonce), STILL_LOADING_MS);
    const giveUp = window.setTimeout(() => setTimedOutNonce(nonce), GIVE_UP_MS);
    return () => {
      window.clearTimeout(slow);
      window.clearTimeout(giveUp);
    };
  }, [waiting, nonce]);

  const wowLines = useMemo(
    () => Object.fromEntries((run ?? []).map((item) => [item.id, item.explanation || ""])),
    [run],
  );

  // #1111: the first /start completion of a UTC day is the day's one streak completion. The day is the one the run
  // finished on, so a run that ends after 00:00 UTC counts for the new day. The browser-local ledger is written first
  // (guests and signed-in users alike, first write of a day wins), so today shows on this browser even if the save fails.
  const countTowardStreak = (finished: QuizRunState, summary: ReturnType<typeof summarizeQuizRun>) => {
    if (isAuthLoading || finished.identityKey !== identityKey) return;
    const date = utcToday(finished.completedAt ? new Date(finished.completedAt) : new Date());
    recordLocalDailyCompletion({
      date,
      correct: summary.correct,
      total: summary.total,
      ...(summary.skipped > 0 ? { skipped: summary.skipped } : {}),
    });
    if (!isAuthenticated) return;
    // The shared ledger cannot tell accounts apart, so this account's unsaved completion is marked too; the marker is
    // cleared once the save succeeds, and a failed save keeps it so today still shows for this account.
    const markerUserId = userId;
    addPendingDailyCompletion(markerUserId, date);
    void saveStarterCompletion({ date, correct: summary.correct, total: summary.total, skipped: summary.skipped }).then(async (saved) => {
      void queryClient.invalidateQueries({ queryKey: DAILY_QUIZ_QUERY_KEY });
      if (!saved) {
        void queryClient.invalidateQueries({ queryKey: DAILY_STREAK_QUERY_KEY });
        return;
      }
      // Today stays counted by the marker until the refetched server answer includes it, so the badge and the
      // milestone celebration never fall back to the previous streak in between.
      const streakKey = [...DAILY_STREAK_QUERY_KEY, markerUserId ?? "unknown"];
      await queryClient.refetchQueries({ queryKey: streakKey, type: "active" });
      // refetchQueries swallows errors, so confirm the cached answer is the refetched one and counts today. A failed
      // refetch keeps the marker (it adds nothing once the server counts today). No cached query: the next mount fetches fresh.
      const state = queryClient.getQueryState<{ completedToday?: boolean }>(streakKey);
      if (!state || (state.status === "success" && state.data?.completedToday === true)) {
        clearPendingDailyCompletion(markerUserId, date);
      }
    });
  };

  const handleComplete = (finished: QuizRunState) => {
    // A finished run is not restored on reload; the next visit composes a fresh five.
    clearStoredStarterRun();
    const summary = summarizeQuizRun(finished);
    countTowardStreak(finished, summary);
    if (summary.scoredTotal === 0) return;
    const snapshot: QuizCompletionSnapshot = {
      runId: finished.runId,
      scope: STARTER_HISTORY_SCOPE,
      completedAt: finished.completedAt ?? new Date().toISOString(),
      correct: summary.correct,
      total: summary.scoredTotal,
      missedItemIds: summary.missedItemIds,
    };
    // The server also stores these as known for the signed-in player (AC 3.6.14); guests keep them off the local record.
    const correctItemIds = finished.itemIds.filter((id) => finished.outcomes[id]?.isCorrect === true);
    // Same rules as the main quiz (AC 3.6.13/3.6.14), with no practice link because the mix is random.
    const guestEligibility = {
      isAuthenticated,
      isAuthLoading,
      runIdentityKey: finished.identityKey,
      currentIdentityKey: identityKey,
    };
    recordGuestCompletion(snapshot, guestEligibility);
    // Browser-local review list (AC 3.14.14): a guest's misses join it, only for a run that stayed anonymous.
    if (isGuestEligible(guestEligibility) && snapshot.missedItemIds.length > 0) {
      addLocalReviewItems(snapshot.missedItemIds);
    }
    if (isAuthenticated && !isAuthLoading && finished.identityKey === identityKey) {
      void recordAuthenticatedCompletion({ ...snapshot, correctItemIds }).then(() => queryClient.invalidateQueries({ queryKey: ["review-queue"] }));
    }
  };

  const handleRestart = (finished: QuizRunState) => {
    trackEventOnce(finished.runId, {
      name: "starter_next_clicked",
      runId: finished.runId,
      position: 4,
      contextType: "home",
      contextId: "starter",
    });
    setNonce(createAnalyticsId());
  };

  const renderContent = () => {
    if (run && !isAuthLoading) {
      return (
        <>
        {repeat && (
          <p role="status" className="mx-auto mb-3 max-w-2xl rounded-lg bg-indigo-50 px-4 py-3 text-sm text-indigo-900" data-testid="starter-repeat-notice">
            You have already played all five of these. We ran out of new ones for now, so a repeat is a chance to lock them in.
          </p>
        )}
        <FixedSetQuiz
          key={`${nonce}:${identityKey}`}
          items={run}
          identityKey={identityKey}
          analytics={{ contextType: "home", contextId: "starter" }}
          browsePath="/categories"
          browseLabel="Explore all topics"
          feedback="wow"
          wowLines={wowLines}
          onQuestionShown={(item) => markStarterSeen([item.id])}
          onAnswer={(item, isCorrect) => recordStarterAnswer(item.id, isCorrect)}
          onComplete={handleComplete}
          onRestart={handleRestart}
          endExtras={(finished) => (
            <>
              <StarterStreakStatus signedIn={isAuthenticated} />
              <StarterEndCards run={run} runId={finished.runId} />
            </>
          )}
          share={(finished) => {
            const summary = summarizeQuizRun(finished);
            return buildGlobalShare({ correct: summary.correct, total: summary.scoredTotal, origin: window.location.origin, path: "/start" });
          }}
        />
        </>
      );
    }
    if (failed) {
      return (
        <div role="alert" className="mx-auto max-w-2xl rounded-lg bg-surface p-4 text-center shadow sm:p-6">
          <h2 className="text-base font-semibold text-gray-900">We couldn&apos;t load your five questions.</h2>
          <p className="mt-1 text-sm text-gray-600">Try again, or pick a topic instead.</p>
          <div className="mt-4 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => setNonce(createAnalyticsId())}
              className="min-h-[44px] rounded-md bg-indigo-600 px-6 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
            >
              Retry
            </button>
            <Link
              to="/categories"
              className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-gray-300 px-6 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
            >
              Browse topics
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div role="status" className="mx-auto max-w-2xl">
        <span className="sr-only">Loading your quiz</span>
        <div aria-hidden="true" className="h-64 animate-pulse rounded-lg bg-surface p-4 shadow" />
        <p className="mt-3 text-center text-sm text-gray-600">Getting your five questions ready...</p>
        {slowNonce === nonce && <p className="mt-1 text-center text-sm text-gray-600">Still loading. One moment.</p>}
      </div>
    );
  };

  return (
    <>
      <SEO
        title="Play a 5-question quiz"
        description="Five quick questions, from flags to brain teasers. Then pick what to explore next."
        canonical="https://www.quizymode.com/start"
        noindex
      />
      <div className="mx-auto max-w-3xl px-3 py-4 sm:px-6">
        {/* The page's one h1 (AC 3.0.35); visually hidden so the quiz layout is unchanged. */}
        <h1 className="sr-only">Play a 5-question quiz</h1>
        {renderContent()}
      </div>
    </>
  );
};

export default StarterQuizPage;
