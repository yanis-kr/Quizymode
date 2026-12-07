import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SEO } from "@/components/SEO";
import { collectionsApi } from "@/api/collections";
import { gamesApi } from "@/api/games";
import { STARTER_POOL_QUERY_KEY, starterApi, type StarterPoolEntry } from "@/api/starter";
import { useAuth } from "@/contexts/AuthContext";
import { HOME_SAMPLE_COLLECTION_ID, HOME_SAMPLE_COLLECTION_NAME } from "@/features/home/homePageData";
import { createAnalyticsId, trackEventOnce } from "@/features/analytics/analyticsEvents";
import { isGuestEligible, recordGuestCompletion } from "@/features/guestHistory/guestHistoryStorage";
import { recordAuthenticatedCompletion } from "@/features/studySessions/recordStudySession";
import { summarizeQuizRun, type QuizCompletionSnapshot, type QuizRunState } from "@/features/items/quiz/quizRun";
import { buildGlobalShare } from "@/features/items/quiz/resultShare";
import { addLocalReviewItems } from "@/features/learningLoop/localReviewList";
import { FixedSetQuiz } from "@/features/learningLoop/FixedSetQuiz";
import { buildCollectionStudyPath } from "@/utils/collectionPath";
import { composeStarterRun, STARTER_RUN_SIZE } from "./composeStarterRun";
import { composeCollectionRun, toStarterEntry } from "./composeCollectionRun";
import { readStarterSeen, markStarterSeen } from "./starterSeen";
import { clearStoredStarterRun, readStoredStarterRun, writeStoredStarterRun, type StoredStarterRun } from "./starterRunStorage";
import { StarterEndCards } from "./StarterEndCards";

const STILL_LOADING_MS = 4000;
const GIVE_UP_MS = 8000;

/** Run history keeps no browsable source (the five questions are a random mix, AC 3.0.29): a non-GUID collection id has none. */
const STARTER_HISTORY_SCOPE = { kind: "collection", collectionId: "starter" } as const;

/** The startup collection's questions, or null when none is set or it cannot be read (the starter pool is used then). */
async function loadStartupItems() {
  try {
    const startup = await gamesApi.getStartup();
    if (!startup) return null;
    return (await collectionsApi.getItems(startup.collectionId, true)).items;
  } catch {
    return null;
  }
}

/**
 * /start (#462, #1033, AC 3.0.2): a five-question quiz from the admin-chosen startup collection, with a short "did you
 * know" card after each answer and explore-next cards at the end. When that collection is not usable the run comes from
 * the seed-managed starter pool; when that fails too (or after 8 seconds) the visitor gets the legacy quick quiz.
 */
const StarterQuizPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: isAuthLoading, userId } = useAuth();
  const identityKey = isAuthenticated ? `user:${userId ?? "unknown"}` : "guest";
  // A run saved in this tab (AC 3.0.32) is restored on mount, so a reload keeps the same five questions.
  const [storedRun] = useState<StoredStarterRun | null>(() => readStoredStarterRun());
  const [nonce, setNonce] = useState<string>(() => storedRun?.nonce ?? createAnalyticsId());
  const [stillLoading, setStillLoading] = useState(false);
  const fallenBack = useRef(false);

  const query = useQuery({
    queryKey: STARTER_POOL_QUERY_KEY,
    queryFn: () => starterApi.getPool(),
    retry: 0,
    staleTime: 5 * 60 * 1000,
  });

  const startupQuery = useQuery({
    queryKey: ["starter-startup-items"],
    queryFn: loadStartupItems,
    retry: 0,
    staleTime: 5 * 60 * 1000,
  });

  // Reads the seen list when the run is composed, so a new run avoids what the last one showed.
  const run = useMemo((): StarterPoolEntry[] | null => {
    // Both sources must have settled, so the source and the fact lines do not change under a run.
    if (startupQuery.isPending || query.isPending) return null;
    const pool = query.data ?? null;
    const items = startupQuery.data ?? [];
    if (storedRun && nonce === storedRun.nonce) {
      const byId = new Map<string, StarterPoolEntry>([
        ...(pool?.items ?? []).map((entry) => [entry.item.id, entry] as const),
        ...items.map((item) => [item.id, toStarterEntry(item, pool)] as const),
      ]);
      const restored = storedRun.itemIds.map((id) => byId.get(id)).filter((entry): entry is StarterPoolEntry => Boolean(entry));
      if (restored.length === STARTER_RUN_SIZE) return restored;
    }
    const seen = readStarterSeen();
    const fromCollection = composeCollectionRun(items, seen, nonce, pool);
    if (fromCollection.length === STARTER_RUN_SIZE) return fromCollection;
    return pool ? composeStarterRun(pool.items, seen, nonce) : [];
  }, [startupQuery.isPending, startupQuery.data, query.isPending, query.data, nonce, storedRun]);

  useEffect(() => {
    if (!run || run.length < STARTER_RUN_SIZE) return;
    writeStoredStarterRun({ nonce, itemIds: run.map((entry) => entry.item.id) });
  }, [run, nonce]);

  const fallbackNeeded = run !== null && run.length < STARTER_RUN_SIZE;
  useEffect(() => {
    if (!fallbackNeeded || fallenBack.current) return;
    fallenBack.current = true;
    navigate(buildCollectionStudyPath("quiz", HOME_SAMPLE_COLLECTION_ID, HOME_SAMPLE_COLLECTION_NAME), { replace: true });
  }, [fallbackNeeded, navigate]);

  const waiting = !run && !fallbackNeeded;
  useEffect(() => {
    if (!waiting) return;
    const slow = window.setTimeout(() => setStillLoading(true), STILL_LOADING_MS);
    const giveUp = window.setTimeout(() => {
      if (fallenBack.current) return;
      fallenBack.current = true;
      navigate(buildCollectionStudyPath("quiz", HOME_SAMPLE_COLLECTION_ID, HOME_SAMPLE_COLLECTION_NAME), { replace: true });
    }, GIVE_UP_MS);
    return () => {
      window.clearTimeout(slow);
      window.clearTimeout(giveUp);
    };
  }, [waiting, navigate]);

  const wowLines = useMemo(
    () => Object.fromEntries((run ?? []).map((entry) => [entry.item.id, entry.wowLine])),
    [run],
  );

  const handleComplete = (finished: QuizRunState) => {
    // A finished run is not restored on reload; the next visit composes a fresh five.
    clearStoredStarterRun();
    const summary = summarizeQuizRun(finished);
    if (summary.scoredTotal === 0) return;
    const snapshot: QuizCompletionSnapshot = {
      runId: finished.runId,
      scope: STARTER_HISTORY_SCOPE,
      completedAt: finished.completedAt ?? new Date().toISOString(),
      correct: summary.correct,
      total: summary.scoredTotal,
      missedItemIds: summary.missedItemIds,
    };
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
      void recordAuthenticatedCompletion(snapshot).then(() => queryClient.invalidateQueries({ queryKey: ["review-queue"] }));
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
        {run && run.length >= STARTER_RUN_SIZE && !isAuthLoading ? (
          <FixedSetQuiz
            key={`${nonce}:${identityKey}`}
            items={run.map((entry) => entry.item)}
            identityKey={identityKey}
            analytics={{ contextType: "home", contextId: "starter" }}
            browsePath="/categories"
            browseLabel="Explore all topics"
            feedback="wow"
            wowLines={wowLines}
            onQuestionShown={(item) => markStarterSeen([item.id])}
            onComplete={handleComplete}
            onRestart={handleRestart}
            endExtras={(finished) => <StarterEndCards run={run} runId={finished.runId} />}
            share={(finished) => {
              const summary = summarizeQuizRun(finished);
              return buildGlobalShare({ correct: summary.correct, total: summary.scoredTotal, origin: window.location.origin, path: "/start" });
            }}
          />
        ) : (
          <div role="status" className="mx-auto max-w-2xl">
            <span className="sr-only">Loading your quiz</span>
            <div aria-hidden="true" className="h-64 animate-pulse rounded-lg bg-surface p-4 shadow" />
            <p className="mt-3 text-center text-sm text-gray-600">Getting your five questions ready...</p>
            {stillLoading && <p className="mt-1 text-center text-sm text-gray-600">Still loading. One moment.</p>}
          </div>
        )}
      </div>
    </>
  );
};

export default StarterQuizPage;
