import { useState } from "react";
import { HeartIcon } from "@heroicons/react/24/outline";
import { HeartIcon as HeartIconSolid } from "@heroicons/react/24/solid";
import { FAVORITE_COLLECTIONS_LIMIT_MESSAGE, useFavoriteCollections } from "../useFavoriteCollections";

interface FavoriteCollectionButtonProps {
  collectionId: string;
}

/**
 * Adds or removes the collection from the visitor's favorites (#1017). The result is announced in a polite live region;
 * a failed save keeps the previous state and shows an alert. At the cap nothing is saved and the limit is explained.
 */
export function FavoriteCollectionButton({ collectionId }: FavoriteCollectionButtonProps) {
  const { isFavorite, toggle, status, saving } = useFavoriteCollections();
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const favorite = isFavorite(collectionId);

  const handleClick = async () => {
    setError(null);
    setAnnouncement("");
    try {
      const result = await toggle(collectionId);
      if (result === "added") setAnnouncement("Added to favorites.");
      else if (result === "removed") setAnnouncement("Removed from favorites.");
      else setError(FAVORITE_COLLECTIONS_LIMIT_MESSAGE);
    } catch {
      setError(
        favorite
          ? "Could not remove this collection from favorites. Please try again."
          : "Could not add this collection to favorites. Please try again.",
      );
    }
  };

  const Icon = favorite ? HeartIconSolid : HeartIcon;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={status !== "ready" || saving}
        className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:opacity-60"
      >
        <Icon className={`h-4 w-4 ${favorite ? "text-rose-600" : ""}`} aria-hidden="true" />
        <span>{favorite ? "Remove from favorites" : "Add to favorites"}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
      {error && (
        <p role="alert" className="max-w-xs break-words text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
