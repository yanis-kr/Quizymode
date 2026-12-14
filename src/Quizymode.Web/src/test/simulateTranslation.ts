/**
 * SIMULATED browser translation for tests (#1090). Like Chrome's translator, it swaps every text node under
 * `root` for a `<font>` wrapper holding new text, which leaves React with references to detached nodes.
 * It does not reproduce real translation: that also merges and reorders nodes per sentence.
 */
export function simulateTranslation(root: Node): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!text.nodeValue?.trim()) continue;
    const outer = document.createElement("font");
    const inner = document.createElement("font");
    inner.textContent = `«${text.nodeValue}»`;
    outer.appendChild(inner);
    text.parentNode?.replaceChild(outer, text);
  }
}

/** The text on screen with the simulator's markers removed. */
export function visibleText(root: Element): string {
  return (root.textContent ?? "").replace(/[«»]/g, "");
}
