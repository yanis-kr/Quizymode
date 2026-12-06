import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useAuth } from "@/contexts/AuthContext";
import { collectionsApi } from "@/api/collections";
import { favoriteCollectionsApi } from "@/api/learningLoop";
import { useLocalVersion, type InterestsStatus } from "@/features/interests/useInterests";
import {
  MAX_FAVORITE_COLLECTIONS,
  normalizeFavoriteCollectionIds,
  readLocalFavoriteCollections,
  writeLocalFavoriteCollections,
} from "@/features/learningLoop/localLearningState";

export const FAVORITE_COLLECTIONS_QUERY_KEY = (userId: string | null | undefined) =>
  ["favorite-collections", userId] as const;

export const FAVORITE_COLLECTIONS_LIMIT_MESSAGE = `You can save up to ${MAX_FAVORITE_COLLECTIONS} favorite collections.`;

/** "limit" means nothing was saved because the list is full. */
export type FavoriteToggleResult = "added" | "removed" | "limit";

/** Guest ids whose collection answers 404; other failures keep the id. Shares the collection page's cache entry. */
async function findMissingCollections(
  ids: string[],
  fetchCollection: (id: string) => Promise<unknown>,
): Promise<string[]> {
  const results = await Promise.allSettled(ids.map((id) => fetchCollection(id)));
  return ids.filter((_, index) => {
    const result = results[index];
    return result.status === "rejected" && isAxiosError(result.reason) && result.reason.response?.status === 404;
  });
}

/**
 * The visitor's favorite collections (#1017): the account's list when signed in, otherwise the ones saved in this
 * browser (at most 10). Guest ids whose collection no longer exists (404) are pruned from browser storage. Signed-in
 * reads and writes never retry, so a failure is shown, not hidden.
 */
export function useFavoriteCollections({ enabled = true }: { enabled?: boolean } = {}) {
  const { isAuthenticated, isLoading: isAuthLoading, userId } = useAuth();
  const queryClient = useQueryClient();
  const localVersion = useLocalVersion();
  const signedIn = isAuthenticated && !isAuthLoading;

  const query = useQuery({
    queryKey: FAVORITE_COLLECTIONS_QUERY_KEY(userId),
    queryFn: () => favoriteCollectionsApi.get(),
    enabled: signedIn && enabled,
    retry: false,
  });

  const local = useMemo(
    () => readLocalFavoriteCollections(),
    // localVersion re-reads browser storage after a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localVersion],
  );

  const guestCheck = useQuery({
    queryKey: ["favorite-collections", "guest-check", local.join(",")],
    queryFn: () =>
      findMissingCollections(local, (id) =>
        queryClient.fetchQuery({
          queryKey: ["collection", id],
          queryFn: () => collectionsApi.getById(id),
          retry: false,
          staleTime: 5 * 60_000,
        }),
      ),
    enabled: !signedIn && !isAuthLoading && enabled && local.length > 0,
    staleTime: Infinity,
    retry: false,
  });

  useEffect(() => {
    const missing = guestCheck.data;
    if (signedIn || !missing || missing.length === 0) return;
    const current = readLocalFavoriteCollections();
    writeLocalFavoriteCollections(current.filter((id) => !missing.includes(id)));
  }, [guestCheck.data, signedIn]);

  const favoriteIds: string[] = signedIn ? normalizeFavoriteCollectionIds(query.data ?? []) : local;
  const status: InterestsStatus = isAuthLoading ? "loading" : !signedIn ? "ready" : query.isSuccess ? "ready" : query.isError ? "error" : "loading";

  const mutation = useMutation({
    mutationFn: async (next: string[]) => {
      if (signedIn) return favoriteCollectionsApi.replace(next);
      if (!writeLocalFavoriteCollections(next)) throw new Error("Storage unavailable");
      return next;
    },
    onSuccess: (saved) => {
      if (signedIn) queryClient.setQueryData(FAVORITE_COLLECTIONS_QUERY_KEY(userId), saved);
    },
  });

  const isFavorite = (collectionId: string) => favoriteIds.includes(collectionId.toLowerCase());

  /** Adds or removes one collection. Rejects when the save fails; the saved list is then unchanged. */
  const toggle = async (collectionId: string): Promise<FavoriteToggleResult> => {
    const id = collectionId.toLowerCase();
    if (favoriteIds.includes(id)) {
      await mutation.mutateAsync(favoriteIds.filter((entry) => entry !== id));
      return "removed";
    }
    if (favoriteIds.length >= MAX_FAVORITE_COLLECTIONS) return "limit";
    await mutation.mutateAsync([...favoriteIds, id]);
    return "added";
  };

  return {
    favoriteIds,
    status,
    isGuest: !signedIn,
    isFavorite,
    toggle,
    saving: mutation.isPending,
    retry: () => void query.refetch(),
  };
}
