import { useEffect, useId, useRef, useState } from "react";

interface StreakBadgeProps {
  streak: number;
  /** Whether today's (UTC) 5-question quiz is already counted. When false the flame is dimmed and the explanation asks to play. */
  playedToday: boolean;
  /** "icon" shows the flame and the number (header); "full" adds the unit, "1 day" / "N days". */
  variant?: "icon" | "full";
  /**
   * true (default): a focusable button that opens the explanation on focus, hover and tap.
   * false: a static span for use inside a link; the parent link must carry the `group` class to show the explanation on hover/focus.
   */
  interactive?: boolean;
  /** Static badges only: render the explanation bubble (shown by the parent's hover/focus). */
  showTooltip?: boolean;
  className?: string;
}

function streakAccessibleName(streak: number): string {
  return `${streak}-day streak`;
}

function streakExplanation(streak: number, playedToday: boolean): string {
  return playedToday
    ? `${streak}-day streak. Finish a 5-question quiz every day to keep it going.`
    : `Play today to keep your ${streak}-day streak`;
}

function FlameIcon({ dimmed }: { dimmed: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className={`h-4 w-4 shrink-0 fill-current text-orange-ink ${dimmed ? "opacity-75" : ""}`}
      data-testid="streak-flame"
      data-dimmed={dimmed ? "true" : "false"}
    >
      <path d="M12 2s1 3.5-1.5 6.5C8.5 11 6 12.8 6 16a6 6 0 0 0 12 0c0-2.2-1-3.800-2.200-5.200-.2 1.400-.9 2.300-2 2.700C14.500 9 13.800 5 12 2z" />
    </svg>
  );
}

const baseClass = "inline-flex items-center gap-1 text-sm font-semibold text-gray-900";

/** Shared streak badge (#1108): flame in the orange-ink token plus the number, no filled background. */
export function StreakBadge({
  streak,
  playedToday,
  variant = "icon",
  interactive = true,
  showTooltip = false,
  className = "",
}: StreakBadgeProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const wrapperRef = useRef<HTMLSpanElement>(null);
  // A tapped button may not take focus (iOS Safari), so a tap elsewhere closes the explanation.
  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);
  if (streak < 1) return null;

  const dimmed = !playedToday;
  const label = streakAccessibleName(streak);
  const explanation = streakExplanation(streak, playedToday);
  const content = (
    <>
      <FlameIcon dimmed={dimmed} />
      <span>{variant === "full" ? `${streak} ${streak === 1 ? "day" : "days"}` : streak}</span>
    </>
  );

  if (!interactive) {
    return (
      <span role="img" aria-label={label} className={`relative ${baseClass} ${className}`}>
        {content}
        {showTooltip && (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-0 top-full z-50 mt-1 hidden w-max max-w-[16rem] rounded-md border border-gray-300 bg-surface px-2 py-1 text-xs font-normal text-gray-900 shadow-md group-hover:block group-focus-visible:block group-focus-within:block"
          >
            {explanation}
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      ref={wrapperRef}
      className={`relative inline-flex ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
        className={`${baseClass} rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500`}
      >
        {content}
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute left-0 top-full z-50 mt-1 w-max max-w-[16rem] rounded-md border border-gray-300 bg-surface px-2 py-1 text-xs font-normal text-gray-900 shadow-md"
        >
          {explanation}
        </span>
      )}
    </span>
  );
}
