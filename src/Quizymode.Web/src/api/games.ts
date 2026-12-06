import { apiClient } from "./client";
import type { AdminGamesStartupResponse, GameRosterResponse, GamesStartupResponse } from "@/types/api";

export const gamesApi = {
  /**
   * Random game-eligible items for 0 to 10 `category[/l1[/l2]]` scopes (none = every category). The server applies the
   * short-text rule before sampling, so sparse scopes still return their playable items (AC 3.20.26).
   */
  getRoster: async (scopes: string[], limit: number = 200): Promise<GameRosterResponse> => {
    const params = new URLSearchParams();
    for (const scope of scopes) params.append("scope", scope);
    params.set("limit", String(limit));
    const response = await apiClient.get<GameRosterResponse>("/games/roster", { params });
    return response.data;
  },

  /** The Games startup collection for first-time visitors, or null when none is set (#1013). */
  getStartup: async (): Promise<GamesStartupResponse | null> => {
    const response = await apiClient.get<GamesStartupResponse | null>("/games/startup");
    const data = response.data;
    return data && typeof data === "object" && data.collectionId ? data : null;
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
