import { apiClient } from "./client";
import type { AdminGamesStartupResponse, GameRosterResponse, StartupQuestionsResponse } from "@/types/api";

export const gamesApi = {
  /**
   * Random game-eligible items for `category[/l1[/l2]]` scopes and favorite collection ids, up to 20 together (no scope
   * and no collection = every category). The server applies the short-text rule before sampling, so sparse scopes still
   * return their playable items, and merges all scopes into one round-robin roster (AC 3.20.26, #1018).
   */
  getRoster: async (scopes: string[], limit: number = 200, collectionIds: string[] = []): Promise<GameRosterResponse> => {
    const params = new URLSearchParams();
    for (const scope of scopes) params.append("scope", scope);
    for (const collectionId of collectionIds) params.append("collection", collectionId);
    params.set("limit", String(limit));
    const response = await apiClient.get<GameRosterResponse>("/games/roster", { params });
    return response.data;
  },

  /**
   * Questions from the startup collection (#1044). `quiz` (default) returns `count` (1-10, default 5) with one flag
   * picture; `game` returns every game-eligible question. `seen` is newest last; unseen questions are preferred.
   */
  getStartupQuestions: async (
    options: { mode?: "quiz" | "game"; count?: number; seen?: string[] } = {},
  ): Promise<StartupQuestionsResponse> => {
    const params = new URLSearchParams();
    if (options.mode) params.set("mode", options.mode);
    if (options.count) params.set("count", String(options.count));
    if (options.seen?.length) params.set("seen", options.seen.slice(-100).join(","));
    const response = await apiClient.get<StartupQuestionsResponse>("/games/startup/questions", { params });
    // A body without an item list (for example an HTML page) counts as a failure, so callers fall back.
    if (!Array.isArray(response.data?.items)) throw new Error("Unexpected startup questions response");
    return response.data;
  },

  getAdminStartup: async (): Promise<AdminGamesStartupResponse> => {
    const response = await apiClient.get<AdminGamesStartupResponse>("/admin/games-startup");
    return response.data;
  },

  setAdminStartup: async (collectionId: string | null): Promise<AdminGamesStartupResponse> => {
    const response = await apiClient.put<AdminGamesStartupResponse>("/admin/games-startup", { collectionId });
    return response.data;
  },
};
