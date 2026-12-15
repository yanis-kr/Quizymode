import { z } from "@/utils/zodConfig";

/**
 * Browser-local starter question history (#1110, AC 3.0.29): `quizymode.starter.v2`. Two lists of item ids, each with the
 * time of its last change, oldest first: `seen` (shown to the player) and `answered` (last answer was correct). Entries
 * older than 30 days and entries beyond the newest 200 are dropped, per list. Separate from `quizymode.guest.v1`, but
 * "Clear guest history" removes it (AC 3.0.17); sign-out does not. Reads tolerate missing, corrupt or oversized data
 * by returning empty lists; writes never throw.
 */
export const STARTER_HISTORY_STORAGE_KEY = "quizymode.starter.v2";
/** The old seen-only document, read once to seed v2 (never written again). */
export const STARTER_HISTORY_V1_STORAGE_KEY = "quizymode.starter.v1";
export const STARTER_HISTORY_MAX = 200;
export const STARTER_HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DOCUMENT_LENGTH = 32 * 1024;
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const entrySchema = z.object({ id: z.string().regex(GUID_PATTERN), at: z.number().finite() });
const documentSchema = z.object({
  version: z.literal(2),
  seen: z.array(z.unknown()),
  answered: z.array(z.unknown()),
});
const v1Schema = z.object({ version: z.literal(1), seen: z.array(z.unknown()) });

export interface StarterHistoryEntry {
  id: string;
  /** Epoch milliseconds of the last change. */
  at: number;
}

export interface StarterHistory {
  seen: StarterHistoryEntry[];
  answered: StarterHistoryEntry[];
}

function emptyHistory(): StarterHistory {
  return { seen: [], answered: [] };
}

/** Valid entries, a repeated id kept once at its newest position, then pruned. */
function cleanList(values: unknown[], now: number): StarterHistoryEntry[] {
  const list: StarterHistoryEntry[] = [];
  for (const value of values.slice(-STARTER_HISTORY_MAX * 2)) {
    const parsed = entrySchema.safeParse(value);
    if (!parsed.success) continue;
    const id = parsed.data.id.toLowerCase();
    const index = list.findIndex((entry) => entry.id === id);
    if (index >= 0) list.splice(index, 1);
    list.push({ id, at: parsed.data.at });
  }
  return prune(list, now);
}

function prune(list: StarterHistoryEntry[], now: number): StarterHistoryEntry[] {
  return list.filter((entry) => now - entry.at <= STARTER_HISTORY_MAX_AGE_MS).slice(-STARTER_HISTORY_MAX);
}

function write(storage: Storage, history: StarterHistory): boolean {
  try {
    storage.setItem(STARTER_HISTORY_STORAGE_KEY, JSON.stringify({ version: 2, ...history }));
    return true;
  } catch {
    return false;
  }
}

/** The v1 seen ids (oldest first) as v2 entries stamped `now`, or empty when v1 is missing or unreadable. */
function readV1(storage: Storage, now: number): StarterHistoryEntry[] {
  try {
    const raw = storage.getItem(STARTER_HISTORY_V1_STORAGE_KEY);
    if (!raw || raw.length > MAX_DOCUMENT_LENGTH) return [];
    const parsed = v1Schema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return cleanList(
      parsed.data.seen.map((id) => ({ id, at: now })),
      now,
    );
  } catch {
    return [];
  }
}

/**
 * The pruned history, oldest first. When no v2 document exists yet, the v1 seen list is carried over once and saved as
 * v2; after that v1 is ignored, even if an older tab writes it. Never throws.
 */
export function readStarterHistory(now: number = Date.now()): StarterHistory {
  try {
    const storage = window.localStorage;
    const raw = storage.getItem(STARTER_HISTORY_STORAGE_KEY);
    if (raw === null) {
      const seen = readV1(storage, now);
      const history: StarterHistory = { seen, answered: [] };
      if (seen.length > 0) write(storage, history);
      return history;
    }
    if (raw.length > MAX_DOCUMENT_LENGTH) return emptyHistory();
    const parsed = documentSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyHistory();
    return { seen: cleanList(parsed.data.seen, now), answered: cleanList(parsed.data.answered, now) };
  } catch {
    return emptyHistory();
  }
}

function update(change: (history: StarterHistory, now: number) => void, now: number): boolean {
  try {
    const history = readStarterHistory(now);
    change(history, now);
    return write(window.localStorage, {
      seen: prune(history.seen, now),
      answered: prune(history.answered, now),
    });
  } catch {
    return false;
  }
}

function touch(list: StarterHistoryEntry[], id: string, now: number): void {
  const index = list.findIndex((entry) => entry.id === id);
  if (index >= 0) list.splice(index, 1);
  list.push({ id, at: now });
}

/** A question was shown: it joins `seen` (a repeat moves to the newest end). Returns false if storage failed. */
export function markStarterSeen(ids: string[], now: number = Date.now()): boolean {
  return update((history) => {
    for (const id of ids.filter((value) => GUID_PATTERN.test(value))) touch(history.seen, id.toLowerCase(), now);
  }, now);
}

/** The first answer to a question: correct joins `answered`, wrong removes it. `seen` is untouched. */
export function recordStarterAnswer(id: string, isCorrect: boolean, now: number = Date.now()): boolean {
  if (!GUID_PATTERN.test(id)) return false;
  const key = id.toLowerCase();
  return update((history) => {
    if (isCorrect) touch(history.answered, key, now);
    else history.answered = history.answered.filter((entry) => entry.id !== key);
  }, now);
}

/** Removes the v2 document (Clear guest history, AC 3.0.17). Returns false when the browser refused. */
export function clearStarterHistory(): boolean {
  try {
    window.localStorage.removeItem(STARTER_HISTORY_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Ids of both lists, for the repeat check. */
export function historyIdSet(history: StarterHistory): Set<string> {
  return new Set([...history.seen, ...history.answered].map((entry) => entry.id));
}
