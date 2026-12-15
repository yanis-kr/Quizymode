import type { ItemResponse } from "@/types/api";

export const STARTER_RUN_SIZE = 5;

/**
 * The /start run in progress for this tab (#570): `quizymode.starter.run.v1` in sessionStorage. Stores the run nonce and
 * the five questions in order (#1044), so a reload restores them without asking the server again (AC 3.0.32).
 * Cleared when the run completes. Reads tolerate missing or corrupt data by returning null; writes and clears never throw.
 */
export const STARTER_RUN_STORAGE_KEY = "quizymode.starter.run.v1";
/** 3 (#1083): the run holds the questions themselves; an older document is discarded. */
const DOCUMENT_VERSION = 3;
const MAX_DOCUMENT_LENGTH = 64 * 1024;

export interface StoredStarterRun {
  nonce: string;
  items: ItemResponse[];
  /** All five were already in the player's history when the run was composed (#1110); optional in older documents. */
  repeat?: boolean;
}

/** Checks only what a quiz run needs to render. */
function isItem(value: unknown): value is ItemResponse {
  const item = value as Partial<ItemResponse> | null;
  return (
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
    const doc = JSON.parse(raw) as { version?: unknown; nonce?: unknown; items?: unknown };
    if (!doc || doc.version !== DOCUMENT_VERSION || typeof doc.nonce !== "string" || !Array.isArray(doc.items)) return null;
    const items = doc.items.filter(isItem);
    if (items.length !== STARTER_RUN_SIZE || new Set(items.map((item) => item.id)).size !== STARTER_RUN_SIZE) return null;
    return { nonce: doc.nonce, items, repeat: (doc as { repeat?: unknown }).repeat === true };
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
