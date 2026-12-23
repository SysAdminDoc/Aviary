/** A node's text the way it reads on screen: X draws every emoji as an image, so its `alt` counts. */
export function readInlineDisplayRaw(node: Node): string {
  let out = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out += child.textContent ?? "";
    } else if (child.nodeType === 1) {
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === "img") {
        const alt = el.getAttribute("alt")?.trim() ?? "";
        if (alt) out += alt;
      } else if (tag !== "time") {
        out += readInlineDisplayRaw(el);
      }
    }
  }
  return out;
}
