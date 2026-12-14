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

export const starterApi = {
  /**
   * The five starter questions (#1083), in slot order. `seen` is newest last; unseen questions are preferred. Throws when
   * the request fails (503 while a slot has nothing to offer) or the body does not match the contract.
   */
  getQuestions: async (options: { seen?: string[] } = {}): Promise<ItemResponse[]> => {
    const params = new URLSearchParams();
    if (options.seen?.length) params.set("seen", options.seen.slice(-100).join(","));
    const response = await apiClient.get<unknown>("/starter/questions", { params });
    return starterQuestionsSchema.parse(response.data).items as unknown as ItemResponse[];
  },
};
