import type { StarterQuizAdmin, StarterSlot } from "@/api/adminStarterQuiz";

/** The theme of each question position (#1083). Kept by what each collection contains; no selector rule enforces it. */
export const STARTER_SLOT_THEMES: Record<number, string> = {
  1: "Flag",
  2: "Geography map",
  3: "Famous quote",
  4: "Brain teaser",
  5: "Surprising fact",
};

export const starterSlotName = (slot: number): string => `Starter Question ${slot}`;

export const isStarterSlotReady = (slot: StarterSlot): boolean => slot.collectionId !== null && slot.eligibleCount > 0;

/**
 * "5 of 5 ready", or how many slots need attention. A slot the preview could not fill counts too: every slot can have
 * eligible questions while `/start` still has nothing for one of them (all its answers used earlier in the run).
 */
export function starterReadiness(data: StarterQuizAdmin): { attention: number; label: string } {
  const attention = data.slots.filter((s) => !isStarterSlotReady(s) || s.slot === data.failingSlot).length;
  if (attention === 0) return { attention, label: `${data.slots.length} of ${data.slots.length} ready` };
  return { attention, label: attention === 1 ? "1 needs attention" : `${attention} need attention` };
}
