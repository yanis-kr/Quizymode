import { z } from "@/utils/zodConfig";

/** URL parameter that holds the shuffle seed on category, topic and all-categories Lists (#996). */
export const SHUFFLE_SEED_PARAM = "random";

/** Same rule as the API's shuffleSeed (^[A-Za-z0-9]{6,32}$); the UI never sends anything else. */
export const shuffleSeedSchema = z.string().regex(/^[A-Za-z0-9]{6,32}$/);

export function isValidShuffleSeed(value: string | null | undefined): value is string {
  return value != null && shuffleSeedSchema.safeParse(value).success;
}

/** A fresh base36 seed from crypto.getRandomValues, 12 characters, always valid for the API. */
export function generateShuffleSeed(): string {
  const words = new Uint32Array(3);
  crypto.getRandomValues(words);
  const seed = Array.from(words, (word) => word.toString(36).padStart(7, "0")).join("");
  return seed.slice(0, 12);
}
