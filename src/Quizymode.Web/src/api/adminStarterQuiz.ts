import { z } from "@/utils/zodConfig";
import { apiClient } from "./client";
import type { ItemResponse } from "@/types/api";

/**
 * Admin Starter Quiz API (#1083): the five slot collections behind `/start`. Responses are validated so a contract drift
 * shows as an error instead of a half-rendered page. Preview items are checked only for what the page renders.
 */

const previewItemSchema = z
  .object({
    id: z.string().min(1),
    question: z.string(),
    correctAnswer: z.string(),
  })
  .passthrough();

const slotSchema = z.object({
  slot: z.number().int().min(1).max(5),
  collectionId: z.string().nullable(),
  collectionName: z.string().nullable(),
  isOwnedByCaller: z.boolean(),
  itemCount: z.number(),
  eligibleCount: z.number(),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});

export const starterQuizSchema = z.object({
  slots: z.array(slotSchema).length(5),
  preview: z.array(previewItemSchema).nullable(),
  failingSlot: z.number().nullable(),
});

export type StarterSlot = z.infer<typeof slotSchema>;

export interface StarterQuizAdmin {
  slots: StarterSlot[];
  preview: ItemResponse[] | null;
  failingSlot: number | null;
}

const parse = (data: unknown): StarterQuizAdmin => starterQuizSchema.parse(data) as unknown as StarterQuizAdmin;

export const adminStarterQuizApi = {
  get: async (): Promise<StarterQuizAdmin> => {
    const response = await apiClient.get<unknown>("/admin/starter-quiz");
    return parse(response.data);
  },

  /** `collectionId: null` clears the slot. */
  assignSlot: async (slot: number, collectionId: string | null): Promise<StarterQuizAdmin> => {
    const response = await apiClient.put<unknown>(`/admin/starter-quiz/slots/${slot}`, { collectionId });
    return parse(response.data);
  },
};
