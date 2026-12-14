import type { ItemResponse } from "@/types/api";

/** A valid GUID per number so the seen-list tests pass the GUID filter. */
export function guid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** Five items as GET /starter/questions returns them: slot order, first keyword = navigation keyword, no pictures. */
export function starterItems(from = 1): ItemResponse[] {
  const slots = [
    ["geography", "flags"],
    ["geography", "maps"],
    ["humanities", "quotes"],
    ["trivia", "brain-teasers"],
    ["trivia", "surprising-facts"],
  ] as const;
  return slots.map(([category, keyword], index) => {
    const n = from + index;
    return {
      id: guid(n),
      category,
      isPrivate: false,
      createdAt: "2026-10-01T00:00:00Z",
      collections: [],
      question: `Slot question ${n}`,
      correctAnswer: `Right ${n}`,
      incorrectAnswers: [`Wrong ${n}`],
      explanation: `Why ${n}`,
      keywords: [{ id: guid(900 + index), name: keyword, isPrivate: false }],
    };
  });
}
