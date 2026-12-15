import { StreakBadge } from "@/components/StreakBadge";
import { StreakMilestoneCelebration } from "@/features/learningLoop/StreakMilestoneCelebration";
import { useStreak } from "@/features/learningLoop/useStreak";

/**
 * /start results (#1111): the same streak number as the header and /progress, how it is earned, and, for guests, that it
 * lives in this browser only. A milestone (3, 7, 14, 30) is celebrated once; keyed by the number so the celebration is
 * evaluated when the finished run's day lands in the streak.
 */
export function StarterStreakStatus({ signedIn }: { signedIn: boolean }) {
  const { streak, playedToday } = useStreak();
  return (
    <div className="mt-4 flex flex-col items-center gap-1 text-center" data-testid="starter-streak-status">
      {streak > 0 && <StreakBadge streak={streak} playedToday={playedToday} variant="full" />}
      {playedToday && <StreakMilestoneCelebration key={streak} streak={streak} />}
      <p className="text-sm text-gray-700">Finish a 5-question quiz each day to keep your streak.</p>
      {!signedIn && <p className="text-xs text-gray-500">Your streak is saved in this browser only.</p>}
    </div>
  );
}
