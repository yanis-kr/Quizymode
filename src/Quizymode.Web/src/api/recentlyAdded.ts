import { apiClient } from "./client";

/** #1078: one topic or public collection in the Home "Recently Added" lane. */
export interface RecentlyAddedEntry {
  type: "topic" | "collection";
  createdAt: string;
  itemCount: number;
  categorySlug: string | null;
  navKeyword1: string | null;
  navKeyword2: string | null;
  collectionId: string | null;
  name: string | null;
  description: string | null;
}

export interface RecentlyAddedResponse {
  entries: RecentlyAddedEntry[];
}

export const recentlyAddedApi = {
  get: async (): Promise<RecentlyAddedResponse> => {
    const res = await apiClient.get<RecentlyAddedResponse>("/home/recently-added");
    return res.data;
  },
};
