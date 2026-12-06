import { isAxiosError } from "axios";
import { collectionsApi } from "@/api/collections";
import { favoriteCollectionsApi } from "@/api/learningLoop";
import {
  MAX_FAVORITE_COLLECTIONS,
  clearLocalFavoriteCollections,
  normalizeFavoriteCollectionIds,
  readLocalFavoriteCollections,
} from "./localLearningState";

/**
 * After sign-in, merges favorite collections saved in this browser into the account (#1017): the account's order
 * first, then new local ids the account can see (a 403 or 404 drops the id), capped at 10, written with one replace
 * call. The local copy is cleared only after the server accepts the merge; any other failure keeps it for the next
 * page session. `onMerged` receives the final list before the local copy is cleared. Returns true when the claim succeeded.
 */
export async function claimLocalFavoriteCollections(onMerged?: (merged: string[]) => void): Promise<boolean> {
  const local = readLocalFavoriteCollections();
  if (local.length === 0) return false;
  try {
    const server = normalizeFavoriteCollectionIds(await favoriteCollectionsApi.get());
    const merged = [...server];
    for (const id of local) {
      if (merged.length >= MAX_FAVORITE_COLLECTIONS) break;
      if (merged.includes(id)) continue;
      try {
        await collectionsApi.getById(id);
        merged.push(id);
      } catch (error) {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status !== 403 && status !== 404) throw error;
      }
    }
    if (merged.length !== server.length) await favoriteCollectionsApi.replace(merged);
    onMerged?.(merged);
    clearLocalFavoriteCollections();
    return true;
  } catch {
    return false;
  }
}
