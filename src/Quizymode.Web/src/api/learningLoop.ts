import { z } from "@/utils/zodConfig";
import { apiClient } from "./client";
import type { ItemResponse } from "@/types/api";

/** Review queue (REVIEW-001, #117). */
export interface ReviewQueueResponse {
  items: ItemResponse[];
  dueCount: number;
  totalCount: number;
  nextDueAt: string | null;
}

export interface ReviewQueueSummary {
  dueCount: number;
  totalCount: number;
  nextDueAt: string | null;
}

export interface ReviewAnswerResponse {
  itemId: string;
  applied: boolean;
  graduated: boolean;
  intervalDays: number | null;
  dueAt: string | null;
}

export interface ReviewEnqueueResponse {
  itemId: string;
  intervalDays: number;
  dueAt: string;
}

export const reviewQueueApi = {
  get: async (): Promise<ReviewQueueResponse> => (await apiClient.get<ReviewQueueResponse>("/review-queue")).data,
  getSummary: async (): Promise<ReviewQueueSummary> =>
    (await apiClient.get<ReviewQueueSummary>("/review-queue/summary")).data,
  /** Queues one item at the first interval (idempotent); 404 when the item cannot be reviewed (#251). */
  enqueue: async (itemId: string): Promise<ReviewEnqueueResponse> =>
    (await apiClient.post<ReviewEnqueueResponse>(`/review-queue/${encodeURIComponent(itemId)}`)).data,
  answer: async (itemId: string, isCorrect: boolean): Promise<ReviewAnswerResponse> =>
    (await apiClient.post<ReviewAnswerResponse>(`/review-queue/${encodeURIComponent(itemId)}/answers`, { isCorrect })).data,
};

/** Topic interests and cold-start popularity (PERSONAL-001, #116). */
export const interestsApi = {
  get: async (): Promise<string[]> =>
    (await apiClient.get<{ categories: string[] }>("/users/me/interests")).data.categories,
  replace: async (categories: string[]): Promise<string[]> =>
    (await apiClient.put<{ categories: string[] }>("/users/me/interests", { categories })).data.categories,
  popularCategories: async (): Promise<string[]> =>
    (await apiClient.get<{ categories: string[] }>("/home/popular-categories")).data.categories,
};

/** Favorite collections of the signed-in user (#1016, #1017); validated so a malformed response never becomes a list. */
const favoriteCollectionsSchema = z.object({ collectionIds: z.array(z.string()) });

export const favoriteCollectionsApi = {
  get: async (): Promise<string[]> =>
    favoriteCollectionsSchema.parse((await apiClient.get<unknown>("/users/me/favorite-collections")).data).collectionIds,
  replace: async (collectionIds: string[]): Promise<string[]> =>
    favoriteCollectionsSchema.parse((await apiClient.put<unknown>("/users/me/favorite-collections", { collectionIds })).data)
      .collectionIds,
};
