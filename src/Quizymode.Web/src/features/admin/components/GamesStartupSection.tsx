import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { gamesApi } from "@/api/games";
import { collectionsApi } from "@/api/collections";
import { GAME_MIN_ITEMS } from "@/features/games/gameRoster";
import { buildGamePath } from "@/features/games/gameScope";
import { getServerErrorMessage } from "@/utils/apiError";
import type { AdminGamesStartupResponse, CollectionDiscoverItem } from "@/types/api";

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const BUTTON = `inline-flex min-h-[44px] w-full items-center justify-center rounded-md px-4 py-2 text-sm font-semibold sm:w-auto ${RING}`;
const QUERY_KEY = ["adminGamesStartup"] as const;

function saveErrorMessage(error: unknown): string {
  const fallback = isAxiosError(error) && error.response?.status === 400
    ? "That collection is no longer public."
    : "Couldn't save the Games startup setting.";
  return getServerErrorMessage(error, fallback);
}

/** Admin picker for the public collection first-time Games visitors play (#1013). */
export function GamesStartupSection() {
  const queryClient = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<CollectionDiscoverItem | null>(null);
  const [status, setStatus] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  const setting = useQuery({ queryKey: QUERY_KEY, queryFn: () => gamesApi.getAdminStartup(), retry: false });
  const term = search.trim();
  const results = useQuery({
    queryKey: ["collections", "discover", "gamesStartup", term],
    queryFn: () => collectionsApi.discover({ q: term, pageSize: 30 }),
    enabled: term.length > 0,
  });

  const mutation = useMutation({
    mutationFn: (collectionId: string | null) => gamesApi.setAdminStartup(collectionId),
    onSuccess: (data: AdminGamesStartupResponse, collectionId) => {
      queryClient.setQueryData(QUERY_KEY, data);
      setSaveError(null);
      setStatus(collectionId ? "Games startup saved." : "Games startup cleared.");
      if (!collectionId) searchRef.current?.focus();
      else setSelected(null);
    },
    onError: (error) => {
      setStatus("");
      setSaveError(saveErrorMessage(error));
    },
  });

  const handleSave = () => {
    if (!selected) return;
    if (!window.confirm(`First-time Games visitors will play "${selected.name}". Continue?`)) return;
    mutation.mutate(selected.id);
  };

  const handleClear = (name: string) => {
    if (!window.confirm(`Stop using "${name}"? First-time visitors will get all topics.`)) return;
    mutation.mutate(null);
  };

  const current = setting.data;
  let card;
  if (setting.isLoading) {
    card = <p className="text-sm text-gray-600">Loading...</p>;
  } else if (setting.isError || !current) {
    card = (
      <div role="alert" className="space-y-2 text-sm text-red-700">
        <p>Couldn't load the Games startup setting.</p>
        <button type="button" onClick={() => void setting.refetch()} className={`${BUTTON} border border-gray-300 text-gray-700 hover:bg-gray-50`}>
          Retry
        </button>
      </div>
    );
  } else if (!current.collectionId) {
    card = <p className="text-sm text-gray-700">None. First-time visitors get all topics.</p>;
  } else {
    const name = current.name ?? "Collection";
    card = (
      <div className="space-y-2">
        <p className="break-words font-semibold text-gray-900">{name}</p>
        <p className="text-sm text-gray-600">{`${current.itemCount} items`}</p>
        {!current.isPublic ? (
          <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800">This collection is now private. Visitors get all topics until you pick another.</p>
        ) : current.itemCount < GAME_MIN_ITEMS && (
          <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800">{`Only ${current.itemCount} items. Games need at least ${GAME_MIN_ITEMS}. Visitors get all topics.`}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <a
            href={buildGamePath({ kind: "collection", collectionId: current.collectionId, collectionName: current.name })}
            target="_blank"
            rel="noopener noreferrer"
            className={`${BUTTON} border border-indigo-600 text-indigo-ink hover:bg-indigo-50`}
          >
            Preview
          </a>
          <button
            type="button"
            onClick={() => handleClear(name)}
            disabled={mutation.isPending}
            className={`${BUTTON} border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50`}
          >
            Clear
          </button>
        </div>
      </div>
    );
  }

  const items = results.data?.items ?? [];
  let picker;
  if (!term) picker = <p className="text-sm text-gray-600">Type to search collections.</p>;
  else if (results.isLoading) picker = <p className="text-sm text-gray-600">Loading...</p>;
  else if (results.isError) picker = <p role="alert" className="text-sm text-red-700">Couldn't search collections.</p>;
  else if (items.length === 0) picker = <p className="text-sm text-gray-600">No matching public collections.</p>;
  else picker = (
    <div role="radiogroup" aria-label="Public collections" className="max-h-80 space-y-1 overflow-y-auto">
      {items.map((item) => {
        const tooFew = item.itemCount < GAME_MIN_ITEMS;
        return (
          <label
            key={item.id}
            className={`flex min-h-[44px] items-center gap-3 rounded-md border px-3 py-2 text-sm ${tooFew ? "cursor-not-allowed border-gray-200 text-gray-500" : "cursor-pointer border-gray-300 text-gray-900 hover:bg-gray-50"}`}
          >
            <input
              type="radio"
              name="games-startup-collection"
              value={item.id}
              checked={selected?.id === item.id}
              disabled={tooFew}
              onChange={() => setSelected(item)}
              className={`h-4 w-4 ${RING}`}
            />
            <span className="min-w-0 flex-1 break-words">{item.name}</span>
            <span className="shrink-0 text-xs text-gray-600">{tooFew ? "Too few items for games" : `${item.itemCount} items`}</span>
          </label>
        );
      })}
    </div>
  );

  return (
    <section aria-labelledby="games-startup-heading" className="rounded-lg bg-surface p-4 shadow">
      <h2 id="games-startup-heading" className="text-lg font-semibold text-gray-900">Games startup</h2>
      <p className="mt-1 text-sm text-gray-600">The public collection first-time Games visitors play before they choose topics.</p>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>{card}</div>
        <div className="space-y-3">
          <label htmlFor="games-startup-search" className="block text-sm font-medium text-gray-700">Search public collections</label>
          <input
            id="games-startup-search"
            ref={searchRef}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className={`min-h-[44px] w-full rounded-md border border-gray-300 px-3 py-2 text-sm ${RING}`}
          />
          {picker}
          <button
            type="button"
            onClick={handleSave}
            disabled={!selected || mutation.isPending}
            className={`${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50`}
          >
            {mutation.isPending ? "Saving..." : "Set as Games startup"}
          </button>
        </div>
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-sm text-green-800">{status}</p>
      {saveError && <p role="alert" className="mt-1 text-sm text-red-700">{saveError}</p>}
    </section>
  );
}
