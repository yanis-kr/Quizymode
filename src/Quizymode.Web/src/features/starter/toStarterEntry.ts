import type { StarterPoolEntry } from "@/api/starter";
import type { ItemResponse } from "@/types/api";

/** The explore-next world a question belongs to, from its taxonomy; "" when no card matches. */
function worldOf(item: ItemResponse): string {
  const category = (item.category ?? "").trim().toLowerCase();
  const keywords = new Set((item.keywords ?? []).map((entry) => (entry.name ?? "").trim().toLowerCase()));
  if (category === "geography") return keywords.has("flags") ? "flags" : "places";
  if (category === "history") return "time";
  if (keywords.has("astronomy")) return "space";
  if (keywords.has("anatomy")) return "body";
  if (keywords.has("animals")) return "animals";
  if (keywords.has("food-drink")) return "food";
  return "";
}

/** A startup-collection question as a /start run entry; its explanation is the "did you know" line. */
export function toStarterEntry(item: ItemResponse): StarterPoolEntry {
  return { item, world: worldOf(item), wowLine: item.explanation || "" };
}
