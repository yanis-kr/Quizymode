import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { FlagIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { feedbackApi } from "@/api/feedback";
import { minimizePageUrl } from "@/features/feedback/feedbackPageUrl";
import { getFeedbackErrorMessage } from "@/features/feedback/feedbackErrorMessage";
import { getPageViewSessionId } from "@/utils/pageViewTracking";

const MAX_REASON_LENGTH = 4000;

interface ReportCollectionButtonProps {
  collectionId: string;
}

/**
 * Lets a visitor send a public collection to the admin feedback inbox (#945). Reporting changes nothing about the
 * collection. The typed reason survives a failed send and closing the dialog; it is cleared only after a success.
 */
export function ReportCollectionButton({ collectionId }: ReportCollectionButtonProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const titleId = React.useId();
  const reasonId = React.useId();
  const hintId = React.useId();

  const report = useMutation({
    mutationFn: () =>
      feedbackApi.reportCollection({
        type: "reportCollection",
        collectionId,
        currentUrl: minimizePageUrl(window.location.href),
        details: reason.trim(),
        sessionId: getPageViewSessionId(),
      }),
    onSuccess: () => setReason(""),
  });
  const { isPending, isSuccess, reset } = report;
  const canSubmit = reason.trim() !== "" && !isPending;

  const close = React.useCallback(() => {
    if (isPending) return;
    setIsOpen(false);
    reset();
  }, [isPending, reset]);

  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [close, isOpen]);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <FlagIcon className="h-4 w-4" aria-hidden="true" />
        Report collection
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-40 h-full w-full overflow-y-auto bg-black/50">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="relative top-24 mx-auto w-full max-w-md rounded-md border bg-surface p-5 shadow-lg"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 id={titleId} className="text-lg font-medium text-gray-900">
                Report collection
              </h3>
              <button
                type="button"
                onClick={close}
                disabled={isPending}
                className="text-gray-400 hover:text-gray-500 disabled:opacity-50"
                aria-label="Close report dialog"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            {isSuccess ? (
              <>
                <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
                  Thanks. Your report was sent for review.
                </p>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canSubmit) report.mutate();
                }}
              >
                <label htmlFor={reasonId} className="mb-1 block text-sm font-medium text-gray-700">
                  Reason
                </label>
                <textarea
                  id={reasonId}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={5}
                  maxLength={MAX_REASON_LENGTH}
                  required
                  autoFocus
                  readOnly={isPending}
                  aria-describedby={hintId}
                  className="w-full rounded-md border border-gray-300 bg-surface px-3 py-2 text-sm text-gray-900"
                />
                <p id={hintId} className="mt-1 text-xs text-gray-500">
                  {`Say what is wrong with this collection. Up to ${MAX_REASON_LENGTH} characters.`}
                </p>

                {report.error && (
                  <p role="alert" className="mt-3 rounded-md bg-rose-50 p-3 text-sm text-rose-900">
                    {getFeedbackErrorMessage(report.error)}
                  </p>
                )}

                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={close}
                    disabled={isPending}
                    className="rounded-md border border-gray-300 bg-surface px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isPending ? "Sending..." : "Submit report"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
