import { starterApi, type DailyQuestionsCompleteRequest } from "@/api/starter";

const RETRY_DELAYS_MS = [1000, 4000];

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

/**
 * Saves a signed-in /start completion to the account streak (#1111), retrying transient failures like the study-session
 * save. A 400 or 404 is final (the day is out of range, or the API has no such route), so it is not retried. Never
 * throws; the caller has already written the browser-local ledger, so today still shows on this browser either way.
 */
export async function saveStarterCompletion(
  request: DailyQuestionsCompleteRequest,
  delaysMs: number[] = RETRY_DELAYS_MS,
): Promise<boolean> {
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    try {
      await starterApi.complete(request);
      return true;
    } catch (error) {
      const status = statusOf(error);
      if (status === 400 || status === 404 || attempt === delaysMs.length) return false;
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
  return false;
}
