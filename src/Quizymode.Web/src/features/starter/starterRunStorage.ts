import type { StarterPoolEntry } from "@/api/starter";
import { STARTER_RUN_SIZE } from "./composeStarterRun";

/**
 * The /start run in progress for this tab (#570): `quizymode.starter.run.v1` in sessionStorage. Stores the run nonce and
 * the five questions in order (#1044), so a reload restores them without asking the server again (AC 3.0.32).
 * Cleared when the run completes. Reads tolerate missing or corrupt data by returning null; writes and clears never throw.
 */
export const STARTER_RUN_STORAGE_KEY = "quizymode.starter.run.v1";
const DOCUMENT_VERSION = 2;
const MAX_DOCUMENT_LENGTH = 64 * 1024;

export interface StoredStarterRun {
  nonce: string;
  entries: StarterPoolEntry[];
}

/** Checks only what a quiz run needs to render. */
function isEntry(value: unknown): value is StarterPoolEntry {
  const entry = value as Partial<StarterPoolEntry> | null;
  const item = entry?.item;
  return (
    typeof entry?.world === "string" &&
    typeof entry.wowLine === "string" &&
    typeof item?.id === "string" &&
    typeof item.question === "string" &&
    typeof item.correctAnswer === "string" &&
    Array.isArray(item.incorrectAnswers) &&
    Array.isArray(item.keywords)
  );
}

export function readStoredStarterRun(): StoredStarterRun | null {
  try {
    const raw = window.sessionStorage.getItem(STARTER_RUN_STORAGE_KEY);
    if (!raw || raw.length > MAX_DOCUMENT_LENGTH) return null;
    const doc = JSON.parse(raw) as { version?: unknown; nonce?: unknown; entries?: unknown };
    if (!doc || doc.version !== DOCUMENT_VERSION || typeof doc.nonce !== "string" || !Array.isArray(doc.entries)) return null;
    const entries = doc.entries.filter(isEntry);
    if (entries.length !== STARTER_RUN_SIZE || new Set(entries.map((entry) => entry.item.id)).size !== STARTER_RUN_SIZE) return null;
    return { nonce: doc.nonce, entries };
  } catch {
    return null;
  }
}

export function writeStoredStarterRun(run: StoredStarterRun): void {
  try {
    window.sessionStorage.setItem(STARTER_RUN_STORAGE_KEY, JSON.stringify({ version: DOCUMENT_VERSION, ...run }));
  } catch {
    // Storage can be blocked; the run still works, it just is not restored after a reload.
  }
}

export function clearStoredStarterRun(): void {
  try {
    window.sessionStorage.removeItem(STARTER_RUN_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}
