import { starterSlotName } from "../starterQuizSlots";

/** Marks a collection that supplies a starter quiz question (#1083). */
export function StarterSlotBadge({ slot }: { slot: number }) {
  return (
    <span className="inline-flex whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
      {starterSlotName(slot)}
    </span>
  );
}
