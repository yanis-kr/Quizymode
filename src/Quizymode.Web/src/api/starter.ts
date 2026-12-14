import { z } from "@/utils/zodConfig";
import { apiClient } from "./client";
import type { ItemResponse } from "@/types/api";

/**
 * Starter questions (#1083), used by /start and the About hook, and the older starter pool (#462), which the web app no
 * longer reads and release 3 removes. Both are validated here; `item` is checked only for what a quiz run needs.
 */
const starterItemSchema = z.object({
  item: z
    .object({
      id: z.string().min(1),
      question: z.string().min(1),
      correctAnswer: z.string().min(1),
      incorrectAnswers: z.array(z.string()).min(1),
    })
    .passthrough(),
  world: z.string().min(1),
  wowLine: z.string(),
});

export const starterPoolSchema = z.object({
  version: z.string(),
  items: z.array(starterItemSchema),
});

const STARTER_QUESTION_COUNT = 5;

const starterQuestionsSchema = z.object({
  items: z.array(starterItemSchema.shape.item).length(STARTER_QUESTION_COUNT),
});

export interface StarterPoolEntry {
  item: ItemResponse;
  world: string;
  wowLine: string;
}

export interface StarterPool {
  version: string;
  items: StarterPoolEntry[];
}

/** React Query key for the pool. */
export const STARTER_POOL_QUERY_KEY = ["starter-pool"] as const;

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

  /** Throws when the request fails or the body does not match the contract. */
  getPool: async (): Promise<StarterPool> => {
    const response = await apiClient.get<unknown>("/starter-pool");
    return starterPoolSchema.parse(response.data) as unknown as StarterPool;
  },
};
