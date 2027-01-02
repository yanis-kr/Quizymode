import type { MouseEvent } from "react";

/** False when the browser should handle the click itself (new tab, new window, download). */
export function isPlainLeftClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
