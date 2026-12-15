import type { ReactNode } from "react";
/**
 * Compact control bar that replaces the inline FilterSection header.
 * Shows a filter trigger button (with active badge) and optional secondary actions.
 */
import { FunnelIcon, SpeakerWaveIcon, PauseIcon, ArrowsRightLeftIcon } from "@heroicons/react/24/outline";
import type { ListenAllState } from "@/hooks/useListenAll";
import { ShowAnswersToggle } from "@/components/ShowAnswersToggle";

interface SortOptionItem {
  value: string;
  label: string;
}

interface FilterControlBarProps {
  hasActiveFilters: boolean;
  /** Number to display in the badge; hidden when 0 or undefined. */
  activeFilterCount?: number;
  onOpenFilters: () => void;
  middleSlot?: ReactNode;
  onOpenMap?: () => void;
  sortBy?: string;
  onSortChange?: (sort: string) => void;
  sortOptions?: SortOptionItem[];
  /** When provided, renders a compact "Show / Hide answers" toggle after the filter button. */
  showAnswers?: boolean;
  onToggleShowAnswers?: () => void;
  /** Disables the toggle while a signed-in visitor's saved setting loads. */
  showAnswersDisabled?: boolean;
  /** When provided, renders a "Listen All / Pause / Resume" TTS button. */
  listenAllState?: ListenAllState;
  onListenAll?: () => void;
  onStopListening?: () => void;
  listenError?: string | null;
  /** When provided, renders a Shuffle button (an action, not a toggle) after Show answers (#996). */
  onShuffle?: () => void;
  /** A seed is active: the button reads "Reshuffle" and uses the active style. */
  shuffleActive?: boolean;
  /** Ignores clicks while the list loads; aria-disabled keeps focus on the button. */
  shuffleBusy?: boolean;
}

export function FilterControlBar({
  hasActiveFilters,
  activeFilterCount,
  onOpenFilters,
  middleSlot,
  onOpenMap,
  sortBy,
  onSortChange,
  sortOptions,
  showAnswers,
  onToggleShowAnswers,
  showAnswersDisabled,
  listenAllState,
  onListenAll,
  onStopListening,
  listenError,
  onShuffle,
  shuffleActive,
  shuffleBusy,
}: FilterControlBarProps) {
  const showSort = sortBy != null && onSortChange != null && sortOptions != null && sortOptions.length > 0;

  return (
    <div className="mb-1 flex flex-wrap items-center gap-2 py-2">
      {/* Filter trigger */}
      <button
        type="button"
        onClick={onOpenFilters}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
          hasActiveFilters
            ? "border-indigo-300 bg-indigo-50 text-indigo-ink hover:bg-indigo-100"
            : "border-gray-200 bg-surface text-gray-600 hover:bg-gray-50"
        }`}
      >
        <FunnelIcon className="h-4 w-4" />
        <span>Filters</span>
        {hasActiveFilters && activeFilterCount != null && activeFilterCount > 0 && (
          <span className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-bold leading-none text-white">
            {activeFilterCount}
          </span>
        )}
      </button>

      {onToggleShowAnswers != null && (
        <ShowAnswersToggle
          showAnswers={showAnswers ?? false}
          onToggle={onToggleShowAnswers}
          disabled={showAnswersDisabled}
        />
      )}

      {onShuffle != null && (
        <button
          type="button"
          onClick={() => {
            if (!shuffleBusy) onShuffle();
          }}
          aria-label={shuffleActive ? "Reshuffle" : "Shuffle"}
          aria-disabled={shuffleBusy ? true : undefined}
          title={shuffleActive ? "Shuffle again" : "Shuffle the order of these questions"}
          className={`inline-flex min-h-[44px] min-w-[44px] justify-center focus-visible:ring-2 focus-visible:ring-indigo-500 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-sm font-medium transition aria-disabled:cursor-wait aria-disabled:opacity-60 ${
            shuffleActive
              ? "border-indigo-300 bg-indigo-50 text-indigo-ink hover:bg-indigo-100"
              : "border-gray-200 bg-surface text-gray-500 hover:bg-gray-50"
          }`}
        >
          <ArrowsRightLeftIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{shuffleActive ? "Reshuffle" : "Shuffle"}</span>
        </button>
      )}

      {onListenAll != null && listenAllState != null && (
        <button
          type="button"
          onClick={onListenAll}
          title={
            listenAllState === "idle"
              ? showAnswers === false
                ? "Listen to all questions (answers hidden)"
                : "Listen to all questions (TTS)"
              : listenAllState === "playing"
              ? "Pause"
              : "Resume"
          }
          className={`inline-flex min-h-[44px] min-w-[44px] justify-center focus-visible:ring-2 focus-visible:ring-indigo-500 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-sm font-medium transition ${
            listenAllState !== "idle"
              ? "border-indigo-300 bg-indigo-50 text-indigo-ink hover:bg-indigo-100"
              : "border-gray-200 bg-surface text-gray-500 hover:bg-gray-50"
          }`}
        >
          {listenAllState === "playing" ? (
            <PauseIcon className="h-4 w-4 shrink-0" />
          ) : (
            <SpeakerWaveIcon className="h-4 w-4 shrink-0" />
          )}
          <span className="hidden sm:inline">
            {listenAllState === "idle"
              ? "Listen All"
              : listenAllState === "playing"
              ? "Pause"
              : "Resume"}
          </span>
        </button>
      )}

      {listenAllState !== "idle" && onStopListening && (
        <button type="button" onClick={onStopListening} className="min-h-[44px] min-w-[44px] rounded-lg border px-2 focus-visible:ring-2 focus-visible:ring-indigo-500">Stop</button>
      )}
      {listenError && <span role="alert" className="text-sm text-red-700">{listenError}</span>}
      {middleSlot}

      {/* Right-side controls */}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {onOpenMap != null && (
          <button
            type="button"
            onClick={onOpenMap}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-surface px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-50"
          >
            Map
          </button>
        )}

        {showSort && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="filter-bar-sort" className="hidden text-sm text-gray-500 sm:block whitespace-nowrap">
              Sort:
            </label>
            <select
              id="filter-bar-sort"
              value={sortBy}
              onChange={(e) => onSortChange!(e.target.value)}
              className="rounded-lg border border-gray-200 bg-surface px-2 py-1.5 text-sm text-gray-700 focus:border-indigo-400 focus:outline-none focus:ring-0"
            >
              {sortOptions!.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
}
