import { useQuery } from "@tanstack/react-query";
import { adminStarterQuizApi } from "@/api/adminStarterQuiz";
import { useAuth } from "@/contexts/AuthContext";

export const STARTER_QUIZ_QUERY_KEY = ["admin", "starter-quiz"] as const;

/**
 * The starter slots, for admins only: anyone else makes no request and gets no data, cached or not (#1083). Refetched on
 * mount so counts follow edits made on the collection page.
 */
export function useStarterQuiz() {
  const { isAuthenticated, isAdmin } = useAuth();
  const enabled = isAuthenticated && !!isAdmin;
  const query = useQuery({
    queryKey: STARTER_QUIZ_QUERY_KEY,
    queryFn: adminStarterQuizApi.get,
    enabled,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  return {
    data: enabled ? query.data : undefined,
    isLoading: enabled && query.isLoading,
    isError: enabled && query.isError,
    refetch: query.refetch,
  };
}

/** The slot number a collection supplies, or undefined (always undefined for non-admins). */
export function findStarterSlot(
  data: ReturnType<typeof useStarterQuiz>["data"],
  collectionId: string | null | undefined,
): number | undefined {
  if (!collectionId) return undefined;
  const id = collectionId.toLowerCase();
  return data?.slots.find((s) => s.collectionId?.toLowerCase() === id)?.slot;
}
