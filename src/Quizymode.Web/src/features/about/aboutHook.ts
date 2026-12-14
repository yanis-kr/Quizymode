import type { ItemResponse } from "@/types/api";

/** One answerable question for the About hook (#884). */
export interface HookQuestion {
  id: string;
  question: string;
  correctAnswer: string;
  options: string[];
  explanation: string;
  source: string;
}

/**
 * Used when the starter questions request fails or has no usable question (AC-A4). The claim was checked on 2026-11-26 against NASA's Saturn facts page, which says Saturn is the only planet with
 * an average density less than water and could float in a bathtub.
 */
export const FALLBACK_HOOK_QUESTION: HookQuestion = {
  id: "about-hook-fallback-saturn",
  question: "Which planet is less dense than water, so it would float in a giant bathtub?",
  correctAnswer: "Saturn",
  options: ["Saturn", "Neptune", "Jupiter", "Mars"],
  explanation: "Saturn is mostly hydrogen and helium, so its average density is lower than water's.",
  source: "https://science.nasa.gov/saturn/facts/",
};

function httpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Text-only, 2 to 4 options, with a source URL (AC-A3b). A picture question has `questionImage` (AC 1.14.4). */
export function isUsableHookItem(item: ItemResponse): boolean {
  if (item.questionImage) return false;
  const optionCount = 1 + item.incorrectAnswers.length;
  if (optionCount < 2 || optionCount > 4) return false;
  if (new Set([item.correctAnswer, ...item.incorrectAnswers]).size !== optionCount) return false;
  return httpUrl(item.source) !== null && item.question.trim().length > 0;
}

export function toHookQuestion(item: ItemResponse): HookQuestion {
  return {
    id: item.id,
    question: item.question,
    correctAnswer: item.correctAnswer,
    options: [item.correctAnswer, ...item.incorrectAnswers],
    explanation: item.explanation || "",
    source: httpUrl(item.source) ?? "",
  };
}

/** The first usable text question, or the static fallback when there is none. */
export function hookQuestionFrom(items: ItemResponse[] | undefined): HookQuestion {
  const usable = items?.find(isUsableHookItem);
  return usable ? toHookQuestion(usable) : FALLBACK_HOOK_QUESTION;
}

/** Deterministic shuffle so a re-render keeps the option order (mulberry32 from the seed). */
export function shuffleOptions(options: string[], seed: number): string[] {
  let state = Math.floor(seed * 0xffffffff) >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const result = [...options];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
