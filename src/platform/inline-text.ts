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

/** What can follow the first character of an emoji and still be the same emoji. */
const EMOJI_TAIL = String.raw`\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u{e0020}-\u{e007f}`;

/** One whole emoji: a keycap, a flag, or a picture with whatever is joined to it. Needs the `u` flag. */
export const EMOJI_PATTERN = String.raw`[\d#*]\ufe0f?\u20e3|[\p{Extended_Pictographic}\p{Regional_Indicator}][${EMOJI_TAIL}]*`;

const NOT_WORDS = new RegExp(String.raw`${EMOJI_PATTERN}|\s`, "gu");

/**
 * The text without its emoji and spaces, for telling whether two copies are of the same text.
 * Aviary saved posts without their emoji up to v1.54.3.
 */
export function wordsOnly(text: string): string {
  return text.replace(NOT_WORDS, "");
}
