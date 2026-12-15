import { useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminStarterQuizApi, type StarterSlot } from "@/api/adminStarterQuiz";
import { collectionsApi } from "@/api/collections";
import { useAuth } from "@/contexts/AuthContext";
import LoadingSpinner from "@/components/LoadingSpinner";
import SaveError from "@/components/SaveError";
import { QuestionImage } from "@/components/study/QuestionImage";
import { STARTER_QUIZ_QUERY_KEY, useStarterQuiz } from "../hooks/useStarterQuiz";
import { STARTER_SLOT_THEMES, starterReadiness, starterSlotName } from "../starterQuizSlots";

const buttonClass =
  "inline-flex min-h-[44px] items-center justify-center rounded-md px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
const secondaryClass = `${buttonClass} border border-gray-300 bg-surface text-gray-700 hover:bg-gray-50`;
const primaryClass = `${buttonClass} bg-indigo-600 text-white hover:bg-indigo-700`;

interface Assignment {
  slot: number;
  /** Null creates the slot's collection (or reuses an unassigned one of that name) before assigning it. */
  collectionId: string | null;
}

interface SlotRowProps {
  slot: StarterSlot;
  /** Ids already supplying a slot; they cannot be picked again. */
  usedIds: Set<string>;
  busy: boolean;
  error: unknown;
  onAssign: (assignment: Assignment) => void;
}

function ChangeCollection({ slot, usedIds, busy, onAssign, onDone }: Omit<SlotRowProps, "error"> & { onDone: () => void }) {
  const [selected, setSelected] = useState("");
  const collections = useQuery({ queryKey: ["collections"], queryFn: () => collectionsApi.getAll() });
  const options = (collections.data?.collections ?? []).filter((c) => !c.isPublic && !usedIds.has(c.id.toLowerCase()));
  const selectId = `starter-slot-${slot.slot}-collection`;

  if (collections.isLoading) return <p className="text-sm text-gray-500">Loading your collections...</p>;
  if (collections.isError)
    return (
      <p role="alert" className="text-sm text-red-600">
        Your collections could not be loaded.
      </p>
    );

  return (
    <div className="mt-3 space-y-2">
      <label htmlFor={selectId} className="block text-sm font-medium text-gray-700">
        {`Collection for ${starterSlotName(slot.slot)}`}
      </label>
      {options.length === 0 ? (
        <p className="text-sm text-gray-600">You have no other private collection to assign.</p>
      ) : (
        <select
          id={selectId}
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
          className="min-h-[44px] w-full max-w-md rounded-md border border-gray-300 bg-surface px-3 py-2 text-sm text-gray-900"
        >
          <option value="">Choose a collection</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {`${c.name} (${c.itemCount})`}
            </option>
          ))}
        </select>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !selected}
          onClick={() => {
            onAssign({ slot: slot.slot, collectionId: selected });
            onDone();
          }}
          className={primaryClass}
        >
          Assign
        </button>
        <button type="button" onClick={onDone} className={secondaryClass}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function SlotRow({ slot, usedIds, busy, error, onAssign }: SlotRowProps) {
  const [changing, setChanging] = useState(false);
  const headingId = `starter-slot-${slot.slot}-heading`;

  return (
    <li>
      <section aria-labelledby={headingId} className="rounded-lg bg-surface p-4 shadow sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 id={headingId} className="text-lg font-semibold text-gray-900">
            {starterSlotName(slot.slot)}
          </h2>
          <span className="text-sm text-gray-500">{STARTER_SLOT_THEMES[slot.slot]}</span>
        </div>
        {slot.collectionId === null ? (
          <p className="mt-1 text-sm text-amber-800">No collection assigned.</p>
        ) : (
          <>
            <p className="mt-1 break-words text-sm font-medium text-gray-800">{slot.collectionName}</p>
            <p className="text-sm text-gray-600">
              {`${slot.itemCount} total, ${slot.eligibleCount} eligible`}
            </p>
          </>
        )}
        {slot.warnings.length > 0 && (
          <ul aria-label="Warnings" className="mt-2 space-y-1">
            {slot.warnings.map((warning) => (
              <li key={warning.code} className="rounded-md bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
                {warning.message}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {slot.collectionId === null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onAssign({ slot: slot.slot, collectionId: null })}
              className={primaryClass}
            >
              Create collection
            </button>
          )}
          {slot.collectionId !== null && slot.isOwnedByCaller && (
            <Link to={`/collections/${slot.collectionId}`} className={primaryClass}>
              Manage questions
            </Link>
          )}
          <button type="button" disabled={busy} aria-expanded={changing} onClick={() => setChanging((v) => !v)} className={secondaryClass}>
            Change
          </button>
        </div>
        {slot.collectionId !== null && !slot.isOwnedByCaller && (
          <p className="mt-2 text-sm text-gray-600">Only the admin who owns this collection can edit its questions.</p>
        )}
        {changing && (
          <ChangeCollection slot={slot} usedIds={usedIds} busy={busy} onAssign={onAssign} onDone={() => setChanging(false)} />
        )}
        <SaveError error={error} fallback="The starter question could not be updated. Please try again." />
      </section>
    </li>
  );
}

const AdminStarterQuizPage = () => {
  const { isAuthenticated, isAdmin, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useStarterQuiz();
  // Set before React re-renders, so a double click cannot start a second create.
  const inFlight = useRef(false);

  const assign = useMutation({
    mutationFn: async ({ slot, collectionId }: Assignment) => {
      let id = collectionId;
      if (id === null) {
        const name = starterSlotName(slot);
        const used = new Set(data?.slots.map((s) => s.collectionId?.toLowerCase()));
        // A run that created the collection but failed to assign it left one behind: reuse it.
        const { collections } = await collectionsApi.getAll();
        const existing = collections.find((c) => c.name === name && !c.isPublic && !used.has(c.id.toLowerCase()));
        id = existing?.id ?? (await collectionsApi.create({ name, isPublic: false, isDiscoverable: false })).id;
      }
      return adminStarterQuizApi.assignSlot(slot, id);
    },
    onSuccess: (updated) => queryClient.setQueryData(STARTER_QUIZ_QUERY_KEY, updated),
    onError: () => queryClient.invalidateQueries({ queryKey: STARTER_QUIZ_QUERY_KEY }),
    onSettled: () => {
      inFlight.current = false;
      void queryClient.invalidateQueries({ queryKey: ["collections"] });
    },
  });

  if (authLoading) return <LoadingSpinner />;
  if (!isAuthenticated || !isAdmin) return <Navigate to="/" replace />;

  const handleAssign = (assignment: Assignment) => {
    if (inFlight.current) return;
    inFlight.current = true;
    assign.mutate(assignment);
  };

  const usedIds = new Set(
    (data?.slots ?? []).flatMap((s) => (s.collectionId ? [s.collectionId.toLowerCase()] : [])),
  );

  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6">
      <Link to="/admin" className="text-sm font-semibold text-indigo-ink hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 text-2xl font-bold text-gray-900">Starter Quiz</h1>
      <p className="mt-1 text-sm text-gray-600">
        A first-time visitor gets one question from each of these five private collections, in this order.
      </p>

      {isLoading && <LoadingSpinner />}
      {isError && !data && (
        <div role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p>The starter quiz could not be loaded.</p>
          <button type="button" onClick={() => void refetch()} className={`${secondaryClass} mt-2`}>
            Retry
          </button>
        </div>
      )}

      {data && (
        <>
          <p className="mt-3 text-sm font-semibold text-gray-800">{starterReadiness(data).label}</p>
          <ol className="mt-3 space-y-3">
            {data.slots.map((slot) => (
              <SlotRow
                key={slot.slot}
                slot={slot}
                usedIds={usedIds}
                busy={assign.isPending}
                error={assign.variables?.slot === slot.slot ? assign.error : null}
                onAssign={handleAssign}
              />
            ))}
          </ol>

          <section aria-labelledby="starter-preview-heading" className="mt-8">
            <h2 id="starter-preview-heading" className="text-xl font-semibold text-gray-900">
              Preview
            </h2>
            {data.preview ? (
              <ol className="mt-3 space-y-3">
                {data.preview.map((item, index) => (
                  <li key={item.id} className="rounded-lg bg-surface p-4 shadow">
                    <p className="break-words text-sm font-medium text-gray-900">
                      {`${index + 1}. ${item.question}`}
                    </p>
                    {item.questionImage && <QuestionImage itemId={item.id} image={item.questionImage} size="sm" />}
                    <p className="mt-1 break-words text-sm text-gray-600">{`Answer: ${item.correctAnswer}`}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                {`No preview: ${data.failingSlot === null ? "a starter question" : starterSlotName(data.failingSlot)} has no question available.`}
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default AdminStarterQuizPage;
