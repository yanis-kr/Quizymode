import { z } from "@/utils/zodConfig";
import { apiClient } from "./client";
import type { ItemResponse } from "@/types/api";

/** Starter questions (#1083), used by /start and the About hook. `item` is checked only for what a quiz run needs. */
const starterItemSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  correctAnswer: z.string().min(1),
  incorrectAnswers: z.array(z.string()).min(1),
}).passthrough();

const STARTER_QUESTION_COUNT = 5;

const starterQuestionsSchema = z.object({
  items: z.array(starterItemSchema).length(STARTER_QUESTION_COUNT),
});

/** POST /daily-questions/completions (#1111): `created` is false when the day was already counted. */
const completeSchema = z.object({ created: z.boolean(), streak: z.number().int().min(0) });
/** GET /daily-questions/streak (#1111). */
const streakSchema = z.object({ streak: z.number().int().min(0), completedToday: z.boolean() });

export type DailyQuestionsCompleteResponse = z.infer<typeof completeSchema>;
export type DailyQuestionsStreak = z.infer<typeof streakSchema>;

export interface DailyQuestionsCompleteRequest {
  /** UTC completion day, yyyy-MM-dd. */
  date: string;
  correct: number;
  /** All five questions, including skipped ones. */
  total: number;
  /** Questions skipped because their picture was unavailable (#403). */
  skipped: number;
}

/** The most ids one compact list carries (the server cap, #1109). */
export const DAILY_HISTORY_MAX_IDS = 200;

/**
 * #1109 encoding: each id becomes the last 8 hex digits of its GUID (4 bytes, big-endian); the list is those suffixes,
 * oldest first, as unpadded Base64URL. Only the newest 200 ids are kept. Ids that are not GUIDs are skipped.
 */
export function encodeHistoryIds(ids: readonly string[]): string {
  const suffixes = ids
    .map((id) => id.replace(/-/g, ""))
    .filter((hex) => /^[0-9a-f]{32}$/i.test(hex))
    .slice(-DAILY_HISTORY_MAX_IDS)
    .map((hex) => hex.slice(24));
  const bytes = suffixes.flatMap((suffix) => [0, 2, 4, 6].map((at) => parseInt(suffix.slice(at, at + 2), 16)));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface StarterQuestionsOptions {
  /** Item ids shown before, oldest first. */
  seen?: string[];
  /** Item ids last answered correctly, oldest first. */
  answered?: string[];
}

function isNotFound(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null)?.response?.status === 404;
}

export const starterApi = {
  /**
   * The five questions, in slot order (#1083, #1110) from GET /daily-questions, with `seen` and `answered` sent as
   * compact lists (empty lists omitted). If the API answers 404 (it was rolled back to before that route), the older
   * GET /starter/questions is used instead with the full-GUID seen list (seen, then answered, newest 100). Throws when
   * the request fails (503 while a slot has nothing to offer) or the body does not match the contract.
   */
  getQuestions: async (options: StarterQuestionsOptions = {}): Promise<ItemResponse[]> => {
    const seen = options.seen ?? [];
    const answered = options.answered ?? [];
    try {
      const params = new URLSearchParams();
      const seenValue = encodeHistoryIds(seen);
      const answeredValue = encodeHistoryIds(answered);
      if (seenValue) params.set("seen", seenValue);
      if (answeredValue) params.set("answered", answeredValue);
      const response = await apiClient.get<unknown>("/daily-questions", { params });
      return starterQuestionsSchema.parse(response.data).items as unknown as ItemResponse[];
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const params = new URLSearchParams();
    const legacy = [...seen, ...answered.filter((id) => !seen.includes(id))].slice(-100);
    if (legacy.length) params.set("seen", legacy.join(","));
    const response = await apiClient.get<unknown>("/starter/questions", { params });
    return starterQuestionsSchema.parse(response.data).items as unknown as ItemResponse[];
  },

  /** Records today's (or yesterday's) five-question completion; the first write of a day wins (#1111). */
  complete: async (request: DailyQuestionsCompleteRequest): Promise<DailyQuestionsCompleteResponse> =>
    completeSchema.parse((await apiClient.post<unknown>("/daily-questions/completions", request)).data),
  /**
   * The signed-in user's quiz streak (#1111). Resolves to null when the API answers 404 (it was rolled back to before
   * that route), so callers fall back to the browser-local ledger without an error.
   */
  getStreak: async (): Promise<DailyQuestionsStreak | null> => {
    try {
      return streakSchema.parse((await apiClient.get<unknown>("/daily-questions/streak")).data);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  },
};
